"""
VIGILOPS FastAPI application entry point.

This module initializes the minimal backend foundation:
- Configures CORS for the Next.js frontend (local dev and deployed origins)
- Exposes root (`/`) and health (`/health`) endpoints
- Reserves the `/api/v1` router prefix for upcoming feature modules
  (incidents, approvals, AI analysis, and runbooks)
"""

import logging

from fastapi import APIRouter, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.routers import approvals, incidents, simulations
from app.supabase_client import SupabaseConfigurationError, check_supabase_connection

logger = logging.getLogger(__name__)

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    debug=settings.debug,
    description="Backend API foundation for the VIGILOPS IT Operations Control Centre.",
)


@app.exception_handler(SupabaseConfigurationError)
def supabase_configuration_exception_handler(
    _request: Request,
    exc: SupabaseConfigurationError,
) -> JSONResponse:
    """Return safe 503 JSON response when Supabase backend config is missing."""
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": str(exc)},
    )


# Allow requests from configured local and deployed frontend origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Router for v1 API endpoints (mounted under /api/v1).
api_v1_router = APIRouter(prefix=settings.api_v1_prefix)


@api_v1_router.get("/health/supabase", tags=["health"])
def supabase_health_check() -> dict[str, str]:
    """
    Verify live read-only connectivity to the configured Supabase project.

    Returns 200 when an authenticated read-only request succeeds, or a safe 503
    without exposing credentials or internal secrets if configuration is missing
    or the connection fails.
    """
    try:
        check_supabase_connection()
    except SupabaseConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from None
    except Exception as exc:
        # Log only the exception type so tokens, URLs, or headers are never logged.
        logger.warning("Supabase connectivity check failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase connection check failed.",
        ) from None

    return {"status": "connected", "service": "supabase"}


api_v1_router.include_router(simulations.router)
api_v1_router.include_router(incidents.router)
api_v1_router.include_router(approvals.router)

app.include_router(api_v1_router)


@app.get("/", tags=["meta"])
def read_root() -> dict[str, str]:
    """Return a basic welcome response identifying the VIGILOPS backend."""
    return {
        "service": settings.app_name,
        "version": settings.app_version,
        "status": "running",
        "api_v1_prefix": settings.api_v1_prefix,
        "message": "Welcome to the VIGILOPS backend API.",
    }


@app.get("/health", tags=["health"])
def health_check() -> dict[str, str]:
    """Return the current health status of the backend service."""
    return {
        "status": "ok",
        "service": settings.app_name,
        "environment": settings.environment,
        "version": settings.app_version,
    }
