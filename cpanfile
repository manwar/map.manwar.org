# Server dependencies — install with:  cpanm --installdeps .
requires 'perl', '5.038';

requires 'PAGI::FastAPI';
requires 'Future::AsyncAwait';
requires 'Types::Standard';
requires 'Module::Load';
requires 'JSON::PP';

# Maps offered by server/conf/explorer.json (install the ones you list there)
requires 'Map::Tube';
requires 'Map::Tube::London';
requires 'Map::Tube::Delhi';
requires 'Map::Tube::Kolkatta';
requires 'Map::Tube::Barcelona';
requires 'Map::Tube::Madrid';
