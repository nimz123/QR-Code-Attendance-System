
## Running with Docker Compose

First copy `.env.example` to `.env` and set `JWT_SECRET`, `ADMIN_PASSWORD` and the two `S3_` keys. Then start the app and its PostgreSQL database:

    docker compose up -d --build

Open http://localhost:5001. Data is kept in the `pgdata` volume and photos in `photodata`. `docker compose down` keeps it; `docker compose down -v` deletes it.

For development with hot reload, run only the database in Docker:

    cp .env.example .env
    docker compose up -d db storage
    npm install
    npm run db:migrate
    npm run dev

If the app container is running, stop it first (`docker compose stop app`) because both use port 5001.
