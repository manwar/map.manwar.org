#!/usr/bin/env perl

use v5.38;
use strict;
use warnings;
use PAGI::FastAPI;
use Types::Standard qw(Str Maybe);
use Future::AsyncAwait;
use Module::Load qw(load);

# Allowlist of installed Map::Tube::* CPAN distributions on the host machine.
# Keeping an explicit allowlist prevents arbitrary module loading from user input.
my %ALLOWED_MAPS = (
    London    => 'Map::Tube::London',
    Delhi     => 'Map::Tube::Delhi',
    Kolkatta  => 'Map::Tube::Kolkatta',
    Barcelona => 'Map::Tube::Barcelona',
    Madrid    => 'Map::Tube::Madrid',
);

# Cache instantiated Map::Tube objects in memory so maps are loaded once per worker.
my %TUBE_INSTANCES;

# Helper to lazily load and instantiate a Map::Tube::* distribution.
sub _get_tube ($map) {
    my $module = $ALLOWED_MAPS{$map};
    return undef unless $module;

    unless ( exists $TUBE_INSTANCES{$map} ) {
        load $module;
        $TUBE_INSTANCES{$map} = $module->new;
    }

    return $TUBE_INSTANCES{$map};
}

# Normalise a link / other_link value to a comma-separated list of station ids.
# Handles undef, a plain comma-separated string, or an arrayref of ids or nodes.
sub _ids ($v) {
    return '' unless defined $v;
    return join ',', map { ref $_ ? $_->id : $_ } @$v if ref $v eq 'ARRAY';
    return "$v";
}

# Collect every station on the map once, via get_stations() per line.
sub _all_stations ($tube) {
    my %seen;
    return
        grep { !$seen{ $_->id }++ }
        map  { @{ $tube->get_stations( $_->name ) || [] } }
        @{ $tube->lines };
}

# Instantiate the PAGI::FastAPI application.
my $app = PAGI::FastAPI->new(
    title   => 'Map::Tube Routing API',
    version => '1.0.0',
);

# Configure CORS headers so https://map.manwar.org and local dev servers can call the API.
$app->add_cors(
    origins => [
        'https://map.manwar.org',
        'http://localhost:8080',
        'http://127.0.0.1:8080',
        'http://0.0.0.0:8080',
        'http://localhost:8081',
        'http://127.0.0.1:8081',
        'http://0.0.0.0:8081',
    ],
    methods => [ 'GET', 'OPTIONS' ],
    headers => [ 'Content-Type', 'Accept' ],
);

# Lifespan startup hook.
$app->on_startup(async sub {
    warn "Map::Tube PAGI::FastAPI service initialized\n";
});

# Healthcheck endpoint to verify server and configured maps.
$app->get(
    '/health',
    handler => async sub ($c) {
        return {
            status  => 'ok',
            service => 'Map::Tube Routing API',
            maps    => [ sort keys %ALLOWED_MAPS ],
        };
    },
);

# Return the full line and station graph for a requested Map::Tube map.
$app->get(
    '/api/map-tube/map',
    query => {
        map => Maybe[Str],
    },
    handler => async sub ($c) {
        my $map = $c->param('map') || 'London';

        unless ( exists $ALLOWED_MAPS{$map} ) {
            $c->status(400);
            return { error => "Unsupported map: $map" };
        }

        my $result = eval {
            my $tube   = _get_tube($map);
            my $module = $ALLOWED_MAPS{$map};

            my @lines = map {
                {
                    id    => $_->id,
                    name  => $_->name,
                    color => ( $_->can('color') ? $_->color : undef ),
                }
            } @{ $tube->lines };

            my @stations = map {
                my $st = $_;
                {
                    id         => $st->id,
                    name       => $st->name,
                    line       => join( ',', map { $_->name } @{ $st->line || [] } ),
                    link       => _ids( $st->link ),
                    other_link => _ids( $st->can('other_link') ? $st->other_link : undef ),
                }
            } _all_stations($tube);

            return {
                name     => $tube->name,
                map      => $map,
                module   => $module,
                lines    => { line => \@lines },
                stations => { station => \@stations },
            };
        };

        if ($@) {
            my $err = "$@";
            $c->status(422);
            return { error => $err };
        }

        return $result;
    },
);

# Compute the shortest route between two stations using Map::Tube->get_shortest_route().
$app->get(
    '/api/map-tube/route',
    query => {
        map  => Maybe[Str],
        from => Str,
        to   => Str,
    },
    handler => async sub ($c) {
        my $map  = $c->param('map')  || 'London';
        my $from = $c->param('from') // '';
        my $to   = $c->param('to')   // '';

        unless ( exists $ALLOWED_MAPS{$map} ) {
            $c->status(400);
            return { error => "Unsupported map: $map" };
        }

        $from =~ s/^\s+|\s+$//g;
        $to   =~ s/^\s+|\s+$//g;

        unless ( length($from) && length($to) ) {
            $c->status(400);
            return { error => 'Missing from or to parameter' };
        }

        my $result = eval {
            my $tube   = _get_tube($map);
            my $module = $ALLOWED_MAPS{$map};
            my $route  = $tube->get_shortest_route( $from, $to );

            die "No route found from '$from' to '$to' on $map\n" unless $route;

            my @nodes = map {
                {
                    id    => $_->id,
                    name  => $_->name,
                    lines => [ map { $_->name } @{ $_->line || [] } ],
                }
            } @{ $route->nodes };

            return {
                map       => $map,
                module    => $module,
                from      => $from,
                to        => $to,
                stops     => ( scalar(@nodes) > 0 ? scalar(@nodes) - 1 : 0 ),
                as_string => $route->as_string,
                nodes     => \@nodes,
            };
        };

        if ($@) {
            my $err = "$@";
            $c->status(422);
            return { error => $err };
        }

        return $result;
    },
);

# Export the PAGI application coderef for pagi-server.
$app->to_app;
