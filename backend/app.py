from config import Config
from extensions import close_db
from flask import Flask
from routes import account_bp, health_bp


def create_app():
    app = Flask(__name__, static_folder="../frontend", static_url_path="")
    app.config.from_object(Config)

    app.register_blueprint(health_bp, url_prefix="/api")
    app.register_blueprint(account_bp, url_prefix="/api/account")

    app.teardown_appcontext(close_db)

    @app.get("/")
    def index():
        return app.send_static_file("index.html")

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
