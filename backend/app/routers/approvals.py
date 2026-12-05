"""Approval listing and human decision API routes backed by Supabase."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.db.repositories import DatabaseRepositoryError
from app.schemas.remediation import (
    ApprovalActionResponse,
    ApprovalDecisionRequest,
    ApprovalListResponse,
    ApprovalStatus,
)
from app.security import verify_operator_api_key
from app.services.approval_service import (
    ApprovalConflictError,
    ApprovalDependencyError,
    ApprovalNotFoundError,
    ApprovalPartialFailureError,
    PolicyViolationError,
    decide_approval,
    list_approvals,
)
from app.services.incident_service import IncidentNotFoundError
from app.supabase_client import SupabaseClientDep

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/approvals",
    tags=["approvals"],
    dependencies=[Depends(verify_operator_api_key)],
)


@router.get("", response_model=ApprovalListResponse)
def list_approvals_endpoint(
    supabase: SupabaseClientDep,
    incident_id: str | None = Query(default=None),
    status_filter: ApprovalStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> ApprovalListResponse:
    """List approval requests ordered newest-first with optional incident/status filtering."""
    try:
        result = list_approvals(
            supabase,
            incident_id=incident_id.strip() if incident_id else None,
            status=status_filter,
            limit=limit,
            offset=offset,
        )
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except Exception as exc:
        logger.warning("Approval list query failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to retrieve approvals from Supabase.",
        ) from None

    return ApprovalListResponse.model_validate(result)


@router.post("/{approval_id}/decision", response_model=ApprovalActionResponse)
def decide_approval_endpoint(
    approval_id: str,
    payload: ApprovalDecisionRequest,
    request: Request,
    supabase: SupabaseClientDep,
) -> ApprovalActionResponse:
    """Approve or reject a pending human approval request."""
    normalized_id = approval_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="approval_id must not be empty.",
        )

    client_host = request.client.host if request.client else None

    try:
        result = decide_approval(
            supabase,
            normalized_id,
            decision=payload.decision,
            reviewer_identifier=payload.reviewer_identifier,
            decision_notes=payload.decision_notes,
            source_ip=client_host,
        )
    except ApprovalNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except PolicyViolationError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from None
    except ApprovalConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from None
    except ApprovalDependencyError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    except (ApprovalPartialFailureError, DatabaseRepositoryError) as exc:
        logger.warning("Approval decision persistence failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to persist approval decision completely.",
        ) from None
    except Exception as exc:
        logger.warning("Unexpected error during approval decision (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to process approval decision.",
        ) from None

    return ApprovalActionResponse.model_validate(result)
