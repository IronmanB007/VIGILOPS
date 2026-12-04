"""
VIGILOPS FastAPI application entry point.

This module initializes the minimal backend foundation:
- Configures CORS for the Next.js frontend (local dev and deployed origins)
- Exposes root (`/`) and health (`/health`) endpoints
- Reserves the `/api/v1` router prefix for upcoming feature modules
  (incidents, approvals, AI analysis, and runbooks)
"""

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    debug=settings.debug,
    description="Backend API foundation for the VIGILOPS IT Operations Control Centre.",
)

# Allow requests from configured local and deployed frontend origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Reserved router for future v1 API endpoints (mounted under /api/v1).
# Future modules (e.g., incidents, approvals, ai_analysis, runbooks) will
# register their routers here and inject the server-side Supabase client via
# `app.supabase_client.get_supabase` (or `SupabaseClientDep`).
api_v1_router = APIRouter(prefix=settings.api_v1_prefix)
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
