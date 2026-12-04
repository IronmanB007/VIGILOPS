"""Simulation API routes for listing MVP scenarios and launching controlled simulations."""

import logging

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.db.repositories import DatabaseRepositoryError
from app.schemas.simulation import (
    ScenarioDefinitionResponse,
    ScenarioListResponse,
    SimulationLaunchRequest,
    SimulationLaunchResponse,
)
from app.security import verify_operator_api_key
from app.services.scenarios import UnknownScenarioError, list_scenarios
from app.services.simulation_service import (
    SimulationDependencyError,
    SimulationPartialFailureError,
    launch_simulation,
)
from app.supabase_client import SupabaseClientDep

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/simulations",
    tags=["simulations"],
    dependencies=[Depends(verify_operator_api_key)],
)


@router.get("/scenarios", response_model=ScenarioListResponse)
def get_simulation_scenarios() -> ScenarioListResponse:
    """Return the 5 finalized executable MVP incident simulation scenarios."""
    definitions = list_scenarios()
    items = [
        ScenarioDefinitionResponse(
            scenario_key=item.scenario_key,
            code=item.code,
            title=item.title,
            category=item.category,
            affected_service_slug=item.affected_service_slug,
            affected_service_name=item.affected_service_name,
            runbook_code=item.runbook_code,
            action_key=item.action_key,
            fault_label=item.fault_label,
            detection_summary=item.detection_summary,
            description=item.description,
            business_impact=item.business_impact,
            primary_metric_label=item.primary_metric_label,
            recovery_threshold_label=item.recovery_threshold_label,
            default_symptoms=list(item.default_symptoms),
            simulated=True,
        )
        for item in definitions
    ]
    return ScenarioListResponse(items=items, total=len(items))


@router.post(
    "/launch",
    response_model=SimulationLaunchResponse,
    status_code=status.HTTP_201_CREATED,
)
def launch_simulation_endpoint(
    payload: SimulationLaunchRequest,
    request: Request,
    supabase: SupabaseClientDep,
) -> SimulationLaunchResponse:
    """
    Launch a controlled simulation for one of the 5 MVP scenarios.

    Priority, service binding, runbook matching, initial status, and telemetry
    are derived strictly on the backend and persisted as a distinct simulated
    incident in Supabase.
    """
    client_host = request.client.host if request.client else None

    try:
        result = launch_simulation(
            supabase,
            payload.scenario_key,
            source_ip=client_host,
        )
    except UnknownScenarioError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from None
    except SimulationDependencyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from None
    except SimulationPartialFailureError as exc:
        logger.warning(
            "Simulation launch partial failure on %s (%s).",
            exc.failed_step,
            exc.cause_type,
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "message": "Simulation incident was created, but a subsequent audit/event write failed.",
                "failed_step": exc.failed_step,
                "incident_created": True,
                "incident_id": exc.incident_id,
                "incident_key": exc.incident_key,
                "event_created": exc.event_created,
                "audit_logged": exc.audit_logged,
            },
        ) from None
    except DatabaseRepositoryError as exc:
        logger.warning("Simulation persistence returned empty data (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to persist simulated incident.",
        ) from None
    except Exception as exc:
        logger.warning("Simulation launch failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to complete simulation launch against Supabase.",
        ) from None

    return SimulationLaunchResponse.model_validate(result)
