from __future__ import annotations
import hmac
import json
import logging
from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.services.notification_service import (
    NotificationService,
    verify_meta_webhook_signature,
)

logger = logging.getLogger("smart_queue.webhooks")

router = APIRouter(tags=["Webhooks"])


@router.get(
    "/api/webhooks/whatsapp",
    response_class=PlainTextResponse,
    status_code=status.HTTP_200_OK,
    summary="Verify Meta WhatsApp Cloud API Webhook Challenge",
)
def verify_whatsapp_webhook(
    hub_mode: Optional[str] = Query(default=None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(default=None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(default=None, alias="hub.challenge"),
) -> PlainTextResponse:
    expected_token = (settings.META_WA_VERIFY_TOKEN or "").strip()
    if (
        hub_mode != "subscribe"
        or not expected_token
        or hub_verify_token is None
        or hub_challenge is None
        or not hmac.compare_digest(hub_verify_token, expected_token)
    ):
        logger.warning("Rejected Meta WhatsApp webhook challenge verification.")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Webhook verification failed.",
        )

    logger.info("Verified Meta WhatsApp webhook subscription challenge.")
    return PlainTextResponse(content=hub_challenge, status_code=status.HTTP_200_OK)


@router.post(
    "/api/webhooks/whatsapp",
    status_code=status.HTTP_200_OK,
    summary="Receive Meta WhatsApp Cloud API Delivery & Inbound Webhooks",
)
async def receive_whatsapp_webhook(
    request: Request,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    raw_body = await request.body()
    signature_header = request.headers.get("X-Hub-Signature-256")
    if not verify_meta_webhook_signature(raw_body, signature_header):
        logger.warning("Rejected Meta WhatsApp webhook with invalid or missing signature.")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid webhook signature.",
        )

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid webhook JSON payload.",
        )

    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid webhook JSON payload.",
        )

    summary = NotificationService.process_meta_webhook_payload(db=db, payload=payload)
    statuses_updated = int(summary.get("statuses_updated", 0))
    opt_outs_processed = int(summary.get("opt_outs_processed", 0))
    logger.info(
        "Processed Meta WhatsApp webhook event: statuses_updated=%d opt_outs_processed=%d",
        statuses_updated,
        opt_outs_processed,
    )
    return {
        "status": "ok",
        "statuses_updated": statuses_updated,
        "opt_outs_processed": opt_outs_processed,
    }
