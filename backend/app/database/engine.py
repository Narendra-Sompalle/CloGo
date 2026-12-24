from sqlalchemy import create_engine, make_url


def create_database_engine(database_url: str, **options):
    url = make_url(database_url)
    if url.drivername == "postgresql+psycopg":
        # Transaction poolers can switch PostgreSQL sessions between queries.
        options["connect_args"] = {"prepare_threshold": None}
    return create_engine(url, **options)
