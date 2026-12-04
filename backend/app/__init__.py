"""
VIGILOPS Backend Application Package.

Structure:
- main.py: FastAPI application instance, middleware (CORS), root/health routes,
  and the reserved /api/v1 router mount point for future modules.
- config.py: Typed application settings loaded from environment variables and .env.
- supabase_client.py: Server-side Supabase client and reusable FastAPI dependency.
"""
