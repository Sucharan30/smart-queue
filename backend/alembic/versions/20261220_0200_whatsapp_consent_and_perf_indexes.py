"""Add WhatsApp patient consent tracking and performance composite indexes

Revision ID: b72e9c4a3f11
Revises: a94f2b8c1d05
Create Date: 2026-12-20 02:00:00.000000+00:00
"""
from __future__ import annotations

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "b72e9c4a3f11"
down_revision: Union[str, Sequence[str], None] = "a94f2b8c1d05"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("patients") as batch_op:
        batch_op.add_column(
            sa.Column("whatsapp_opt_in", sa.Boolean(), server_default=sa.false(), nullable=False)
        )
        batch_op.add_column(
            sa.Column("whatsapp_consent_updated_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column("whatsapp_opt_in_source", sa.String(length=30), nullable=True)
        )

    with op.batch_alter_table("notification_logs") as batch_op:
        batch_op.add_column(
            sa.Column("consent_captured", sa.Boolean(), server_default=sa.false(), nullable=False)
        )
        batch_op.create_index(
            "ix_notification_status_created",
            ["delivery_status", "created_at"],
            unique=False,
        )

    with op.batch_alter_table("queue_tokens") as batch_op:
        batch_op.create_index(
            "ix_token_doctor_status_completed",
            ["doctor_id", "status", "completed_at"],
            unique=False,
        )


def downgrade() -> None:
    with op.batch_alter_table("queue_tokens") as batch_op:
        batch_op.drop_index("ix_token_doctor_status_completed")

    with op.batch_alter_table("notification_logs") as batch_op:
        batch_op.drop_index("ix_notification_status_created")
        batch_op.drop_column("consent_captured")

    with op.batch_alter_table("patients") as batch_op:
        batch_op.drop_column("whatsapp_opt_in_source")
        batch_op.drop_column("whatsapp_consent_updated_at")
        batch_op.drop_column("whatsapp_opt_in")
