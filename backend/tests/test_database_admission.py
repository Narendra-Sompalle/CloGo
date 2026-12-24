import asyncio

from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from httpx import ASGITransport, AsyncClient

from app.api.middleware import DatabaseAdmissionMiddleware


def test_database_admission_waits_for_migrations_before_serving_database_routes():
    async def run():
        app = FastAPI()
        app.state.database_schema_ready = asyncio.Event()
        app.add_middleware(DatabaseAdmissionMiddleware, limit=1, timeout=0.05)

        @app.get('/health/live')
        @app.get('/health/ready')
        @app.get('/api/v1/paths')
        async def ok():
            return {'ok': True}

        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.get('/health/live')).status_code == 200
            assert (await client.get('/health/ready')).status_code == 503
            waiting = await client.get('/api/v1/paths')
            assert waiting.status_code == 503
            assert waiting.json()['error']['code'] == 'database_starting'
            assert waiting.headers['Retry-After'] == '5'

            app.state.database_schema_ready.set()
            assert (await client.get('/health/ready')).status_code == 200
            assert (await client.get('/api/v1/paths')).status_code == 200

    asyncio.run(run())


def test_database_admission_bounds_waits_and_keeps_liveness_available():
    async def run():
        app = FastAPI()
        app.add_middleware(DatabaseAdmissionMiddleware, limit=1, timeout=0.05)
        entered = asyncio.Event()
        finish = asyncio.Event()

        @app.get('/api/v1/report')
        async def report():
            entered.set()
            await finish.wait()
            return {'ready': True}

        @app.get('/health/live')
        async def health():
            return {'ready': True}

        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            active = asyncio.create_task(client.get('/api/v1/report'))
            try:
                await asyncio.wait_for(entered.wait(), 1)
                assert (await client.get('/health/live')).status_code == 200
                waiting = await client.get('/api/v1/report')
                assert waiting.status_code == 503
                assert waiting.json()['error']['code'] == 'database_busy'
                assert waiting.headers['Retry-After'] == '1'
            finally:
                finish.set()
                assert (await active).status_code == 200
            assert (await client.get('/api/v1/report')).status_code == 200

    asyncio.run(run())


def test_database_admission_releases_slot_during_an_event_stream():
    async def run():
        app = FastAPI()
        app.add_middleware(DatabaseAdmissionMiddleware, limit=1, timeout=0.05)
        entered = asyncio.Event()
        finish = asyncio.Event()

        @app.get('/api/v1/stream')
        async def stream():
            async def events():
                entered.set()
                yield 'event: ready\ndata: {}\n\n'
                await finish.wait()

            return StreamingResponse(events(), media_type='text/event-stream')

        @app.get('/api/v1/report')
        async def report():
            return {'ready': True}

        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            active = asyncio.create_task(client.get('/api/v1/stream'))
            try:
                await asyncio.wait_for(entered.wait(), 1)
                assert (await client.get('/api/v1/report')).status_code == 200
            finally:
                finish.set()
                assert (await active).status_code == 200

    asyncio.run(run())
