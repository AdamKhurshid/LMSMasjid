# Test settings: same as production config but on SQLite so tests run without
# the (unreachable) Supabase Postgres instance.
from .settings import *  # noqa: F401,F403

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': ':memory:',
    }
}
