"""Optional roadmap-to-credential FK helpers during rolling schema upgrades."""

from sqlalchemy import Uuid, column, inspect, select, table, update
from sqlalchemy.orm import Session

_steps = table(
    "certification_journey_steps",
    column("id", Uuid()),
    column("credential_id", Uuid()),
    column("position"),
)


def roadmap_credential_link_available(db: Session) -> bool:
    return any(
        column["name"] == "credential_id"
        for column in inspect(db.connection()).get_columns("certification_journey_steps")
    )


def roadmap_step_credential_id(db: Session, step_id):
    if not roadmap_credential_link_available(db):
        return None
    return db.scalar(select(_steps.c.credential_id).where(_steps.c.id == step_id))


def roadmap_step_credential_ids(db: Session, step_ids):
    if not step_ids or not roadmap_credential_link_available(db):
        return {}
    statement = select(_steps.c.id, _steps.c.credential_id).where(
        _steps.c.id.in_(step_ids), _steps.c.credential_id.is_not(None)
    )
    return {step_id: credential_id for step_id, credential_id in db.execute(statement)}


def link_roadmap_step(db: Session, step_id, credential_id) -> None:
    if roadmap_credential_link_available(db):
        db.execute(update(_steps).where(_steps.c.id == step_id).values(credential_id=credential_id))


def roadmap_step_id_for_credential(db: Session, credential_id):
    if not roadmap_credential_link_available(db):
        return None
    return db.scalar(
        select(_steps.c.id).where(_steps.c.credential_id == credential_id)
        .order_by(_steps.c.position)
        .limit(1)
    )
