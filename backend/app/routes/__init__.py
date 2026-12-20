from fastapi import APIRouter
from app.routes.health import router as health_router
from app.routes.auth import router as auth_router
from app.routes.admin import router as admin_router
from app.routes.clinics import router as clinics_router
from app.routes.departments import router as departments_router
from app.routes.doctors import router as doctors_router
from app.routes.settings import router as settings_router
from app.routes.notifications import router as notifications_router
from app.routes.patients import router as patients_router
from app.routes.tokens import router as tokens_router
from app.routes.registrations import router as registrations_router
from app.routes.queues import router as queues_router
from app.routes.webhooks import router as webhooks_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(auth_router)
api_router.include_router(admin_router)
api_router.include_router(clinics_router)
api_router.include_router(departments_router)
api_router.include_router(doctors_router)
api_router.include_router(settings_router)
api_router.include_router(notifications_router)
api_router.include_router(patients_router)
api_router.include_router(tokens_router)
api_router.include_router(registrations_router)
api_router.include_router(queues_router)
api_router.include_router(webhooks_router)

__all__ = ["api_router"]
