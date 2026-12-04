import pymysql
from config import Config
from flask import g


def get_db():
    if "db" not in g:
        g.db = pymysql.connect(
            host=Config.DB_HOST,
            port=Config.DB_PORT,
            user=Config.DB_USER,
            password=Config.DB_PASSWORD,
            database=Config.DB_NAME,
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=False,
        )

        with g.db.cursor() as cur:
            cur.execute("SET time_zone = '+00:00'")
    return g.db


def close_db(error=None):
    db = g.pop("db", None)
    if db is not None:
        try:
            if error is not None and db.open:
                db.rollback()
            if db.open:
                db.close()
        except pymysql.err.Error:
            pass
