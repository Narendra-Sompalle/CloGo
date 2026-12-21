from fastapi import APIRouter

from app.schemas.responses import HealthLiveResponse

router = APIRouter()


@router.get("/api/health", tags=["health"])
async def health():
    from app.services.ai import ai_runtime

    return {"status": "ok", "runtime": ai_runtime()}


@router.get("/health/live", tags=["health"], response_model=HealthLiveResponse)
async def live():
    return {"status": "ok"}
