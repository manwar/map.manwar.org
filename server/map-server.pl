#!/usr/bin/env perl

# =============================================================================
#  map-server.pl — Map::Tube Explorer API
# -----------------------------------------------------------------------------
#  A small PAGI::FastAPI service that exposes installed Map::Tube::* CPAN
#  distributions as JSON for the browser front end in ../public.
#
#  Endpoints
#    GET /health                               service + map availability
#    GET /api/map-tube/maps                    maps for the network dropdown
#    GET /api/map-tube/lines?map=London        lines, colours, ordered stations
#    GET /api/map-tube/map?map=London          full station graph (lines + links)
#    GET /api/map-tube/route?map=..&from=..&to=..   get_shortest_route()
#
#  Configuration lives in conf/explorer.json (override the path with the
#  MAP_TUBE_EXPLORER_CONF environment variable).
#
#  Run:  pagi-server --port 5000 server/map-server.pl
#  Production: see ../deploy/ (systemd unit, nginx config)
# =============================================================================

use v5.38;
use strict;
use warnings;

use PAGI::FastAPI;
use Types::Standard qw(Str Maybe);
use Future::AsyncAwait;
use Module::Load qw(load);
use Scalar::Util qw(blessed);
use JSON::PP ();
use File::Basename qw(dirname);
use File::Spec;
use Cwd qw(abs_path);

# =============================================================================
# 1. CONFIGURATION
# =============================================================================

# Resolve paths relative to this file, not the current directory or the
# pagi-server binary, so the service starts the same way from anywhere.
my $APP_DIR   = dirname( abs_path(__FILE__) );
my $CONF_FILE = $ENV{MAP_TUBE_EXPLORER_CONF}
    // File::Spec->catfile( $APP_DIR, 'conf', 'explorer.json' );

my $VERSION = '1.2.0';

# Longest station name or map id accepted from a request. Real station names
# are far shorter; the cap keeps junk input away from Map::Tube's lookups.
my $MAX_PARAM_LENGTH = 120;

my $CONFIG = _load_config($CONF_FILE);

# Read and decode the JSON config file. Dies early with a clear message
# because the service is useless without its map catalogue.
sub _load_config ($path) {
    open my $fh, '<:raw', $path
        or die "Cannot read config file '$path': $!\n";
    local $/;
    my $json = <$fh>;
    close $fh;

    my $conf = JSON::PP->new->utf8->relaxed->decode($json);
    die "Config '$path' has no 'maps' list\n"
        unless ref $conf->{maps} eq 'ARRAY' && @{ $conf->{maps} };

    return $conf;
}

# =============================================================================
# 2. MAP CATALOGUE
# -----------------------------------------------------------------------------
# Only maps whose module is installed are offered. The catalogue doubles as
# the allowlist: user input never reaches Module::Load unless it matches.
# =============================================================================

my %MAPS;        # id => catalogue entry
my @MAP_ORDER;   # ids in config order, for the dropdown

for my $entry ( @{ $CONFIG->{maps} } ) {
    my $id     = $entry->{id}     or next;
    my $module = $entry->{module} or next;

    unless ( eval { load $module; 1 } ) {
        warn "Skipping map '$id': $module is not installed\n";
        next;
    }

    $MAPS{$id} = {
        id      => $id,
        name    => $entry->{name} // $module,
        module  => $module,
        flag    => $entry->{flag} // '',
        samples => $entry->{samples} // [],
    };
    push @MAP_ORDER, $id;
}

die "No Map::Tube maps are installed; nothing to serve\n" unless @MAP_ORDER;

my $DEFAULT_MAP = $MAPS{ $CONFIG->{default_map} // '' }
    ? $CONFIG->{default_map}
    : $MAP_ORDER[0];

# Cache instantiated Map::Tube objects so each map is parsed once per worker.
my %TUBE_INSTANCES;

sub _get_tube ($map) {
    my $entry = $MAPS{$map} or return undef;
    $TUBE_INSTANCES{$map} //= $entry->{module}->new;
    return $TUBE_INSTANCES{$map};
}

# =============================================================================
# 3. SERIALISATION HELPERS
# =============================================================================

# Normalise a link / other_link value to a comma-separated list of station ids.
# Handles undef, a plain comma-separated string, or an arrayref of ids or nodes.
sub _ids ($v) {
    return '' unless defined $v;
    return join ',', map { ref $_ ? $_->id : $_ } @$v if ref $v eq 'ARRAY';
    return "$v";
}

# Names of the lines a node belongs to.
sub _node_line_names ($node) {
    return map { $_->name } @{ $node->line || [] };
}

# Ordered station nodes on a line (Map::Tube has no global ->stations).
sub _line_stations ( $tube, $line ) {
    return @{ $tube->get_stations( $line->name ) || [] };
}

# Every station on the map, once, via get_stations() per line.
sub _all_stations ($tube) {
    my %seen;
    return
        grep { !$seen{ $_->id }++ }
        map  { _line_stations( $tube, $_ ) }
        @{ $tube->lines };
}

sub _line_summary ($line) {
    return {
        id    => $line->id,
        name  => $line->name,
        color => ( $line->can('color') ? $line->color : undef ),
    };
}

sub _station_graph_entry ($node) {
    return {
        id         => $node->id,
        name       => $node->name,
        line       => join( ',', _node_line_names($node) ),
        link       => _ids( $node->link ),
        other_link => _ids( $node->can('other_link') ? $node->other_link : undef ),
    };
}

# =============================================================================
# 4. REQUEST HELPERS
# =============================================================================

# Resolve the ?map= parameter, falling back to the default map.
# Returns ( $map_id, undef ) on success or ( undef, $error_body ) on failure.
sub _resolve_map ($c) {
    my $map = $c->param('map') || $DEFAULT_MAP;
    return ( $map, undef ) if exists $MAPS{$map};

    $c->status(400);
    return ( undef, { error => 'Unsupported map: ' . substr( $map, 0, 40 ), maps => [@MAP_ORDER] } );
}

# Turn a die() message into a client-safe one: first line only, without the
# trailing " at /path/to/file.pm line 123." that Perl appends.
sub _client_message ($err) {
    my ($first) = split /\n/, "$err", 2;
    $first //= '';
    $first =~ s/\s+at\s+\S+\s+line\s+\d+\.?\s*\z//;
    return $first;
}

# Map::Tube reports user mistakes (unknown station, missing name, no route) as
# exceptions whose text carries "ERROR" / "(status: N)" and starts with the
# method name ("Map::Tube::get_shortest_route(): ERROR: ..."); our own routes
# die with "No route found". Those are the caller's problem (422). Anything
# else is a bug or a broken map: log it in full and answer with a generic 500
# so paths and internals never reach clients.
sub _is_caller_error ( $err, $message ) {
    return 1 if blessed($err) && $err->can('status');
    return 1 if $message =~ /\bERROR\b/i;
    return 1 if $message =~ /\(status:\s*\d+\)/;
    return 1 if $message =~ /\AMap::Tube::\w+/;
    return 1 if $message =~ /\ANo route found/;
    return 0;
}

sub _error_response ( $c, $err ) {
    warn "Request failed: $err";
    my $message = _client_message($err);

    if ( _is_caller_error( $err, $message ) ) {
        $c->status(422);
        return { error => $message };
    }

    $c->status(500);
    return { error => 'Internal error while processing the request' };
}

# Run a block against the requested map; any die() becomes a JSON error.
sub _with_tube ( $c, $code ) {
    my ( $map, $error ) = _resolve_map($c);
    return $error if $error;

    my $result = eval { $code->( _get_tube($map), $MAPS{$map} ) };
    return $result unless $@;

    return _error_response( $c, $@ );
}

# =============================================================================
# 5. APPLICATION & CORS
# =============================================================================

my $app = PAGI::FastAPI->new(
    title   => 'Map::Tube Explorer API',
    version => $VERSION,
);

$app->add_cors(
    origins => $CONFIG->{cors_origins} // [],
    methods => [ 'GET', 'OPTIONS' ],
    headers => [ 'Content-Type', 'Accept' ],
);

$app->on_startup(async sub {
    # Parsing a map file takes noticeable time; do it now so the first
    # visitor doesn't pay for it. Disable with "preload": false in the config.
    if ( $CONFIG->{preload} // 1 ) {
        for my $id (@MAP_ORDER) {
            eval { _get_tube($id); 1 } or warn "Could not preload map '$id': $@";
        }
    }
    warn sprintf "Map::Tube Explorer API %s ready (%s)\n", $VERSION, join ', ', @MAP_ORDER;
});

# =============================================================================
# 6. ROUTES
# =============================================================================

# --- Health -------------------------------------------------------------------
$app->get(
    '/health',
    handler => async sub ($c) {
        return {
            status  => 'ok',
            service => 'Map::Tube Explorer API',
            version => $VERSION,
            maps    => [@MAP_ORDER],
        };
    },
);

# --- Map catalogue (dropdown) -------------------------------------------------
$app->get(
    '/api/map-tube/maps',
    handler => async sub ($c) {
        return {
            default => $DEFAULT_MAP,
            maps    => [ map { $MAPS{$_} } @MAP_ORDER ],
        };
    },
);

# --- Lines with ordered stations ---------------------------------------------
$app->get(
    '/api/map-tube/lines',
    query   => { map => Maybe[Str] },
    handler => async sub ($c) {
        return _with_tube( $c, sub ( $tube, $entry ) {
            my @lines = map {
                my $line = $_;
                +{
                    %{ _line_summary($line) },
                    stations => [
                        map { +{ id => $_->id, name => $_->name } }
                        _line_stations( $tube, $line )
                    ],
                }
            } @{ $tube->lines };

            return { map => $entry->{id}, lines => \@lines };
        } );
    },
);

# --- Full station graph -------------------------------------------------------
$app->get(
    '/api/map-tube/map',
    query   => { map => Maybe[Str] },
    handler => async sub ($c) {
        return _with_tube( $c, sub ( $tube, $entry ) {
            return {
                name     => $tube->name // $entry->{name},
                map      => $entry->{id},
                module   => $entry->{module},
                lines    => { line    => [ map { _line_summary($_) } @{ $tube->lines } ] },
                stations => { station => [ map { _station_graph_entry($_) } _all_stations($tube) ] },
            };
        } );
    },
);

# --- Shortest route -----------------------------------------------------------
$app->get(
    '/api/map-tube/route',
    query => {
        map  => Maybe[Str],
        from => Str,
        to   => Str,
    },
    handler => async sub ($c) {
        my $from = $c->param('from') // '';
        my $to   = $c->param('to')   // '';
        s/^\s+|\s+$//g for $from, $to;

        unless ( length $from && length $to ) {
            $c->status(400);
            return { error => 'Missing from or to parameter' };
        }
        if ( length $from > $MAX_PARAM_LENGTH || length $to > $MAX_PARAM_LENGTH ) {
            $c->status(400);
            return { error => "Station names are limited to $MAX_PARAM_LENGTH characters" };
        }

        return _with_tube( $c, sub ( $tube, $entry ) {
            my $route = $tube->get_shortest_route( $from, $to )
                or die "No route found from '$from' to '$to' on $entry->{id}\n";

            my @nodes = map {
                +{ id => $_->id, name => $_->name, lines => [ _node_line_names($_) ] }
            } @{ $route->nodes };

            return {
                map       => $entry->{id},
                module    => $entry->{module},
                from      => $from,
                to        => $to,
                stops     => ( @nodes ? @nodes - 1 : 0 ),
                as_string => $route->as_string,
                nodes     => \@nodes,
            };
        } );
    },
);

# =============================================================================
# 7. EXPORT
# =============================================================================

# Return the PAGI application coderef for pagi-server.
$app->to_app;
