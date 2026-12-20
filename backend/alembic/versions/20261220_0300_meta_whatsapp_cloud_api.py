"""Add Meta WhatsApp Cloud API delivery tracking, outbox index, and webhook fields

Revision ID: c8e4d1f29a04
Revises: b72e9c4a3f11
Create Date: 2026-12-20 03:00:00.000000+00:00
"""
from __future__ import annotations

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "c8e4d1f29a04"
down_revision: Union[str, Sequence[str], None] = "b72e9c4a3f11"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("notification_logs") as batch_op:
        batch_op.add_column(
            sa.Column("external_message_id", sa.String(length=160), nullable=True)
        )
        batch_op.add_column(
            sa.Column("template_name", sa.String(length=120), nullable=True)
        )
        batch_op.add_column(
            sa.Column("provider_error_code", sa.String(length=64), nullable=True)
        )
        batch_op.add_column(
            sa.Column("read_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column("failed_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.create_unique_constraint(
            "uq_notification_external_message_id", ["external_message_id"]
        )
        batch_op.create_index(
            "ix_notification_logs_external_message_id",
            ["external_message_id"],
            unique=False,
        )
        batch_op.create_index(
            "ix_notification_outbox_due",
            ["delivery_status", "next_retry_at", "created_at"],
            unique=False,
        )

    with op.batch_alter_table("notification_attempts") as batch_op:
        batch_op.add_column(
            sa.Column("external_message_id", sa.String(length=160), nullable=True)
        )
        batch_op.add_column(
            sa.Column("provider_error_code", sa.String(length=64), nullable=True)
        )


def downgrade() -> None:
    with op.batch_alter_table("notification_attempts") as batch_op:
        batch_op.drop_column("provider_error_code")
        batch_op.drop_column("external_message_id")

    with op.batch_alter_table("notification_logs") as batch_op:
        batch_op.drop_index("ix_notification_outbox_due")
        batch_op.drop_index("ix_notification_logs_external_message_id")
        batch_op.drop_constraint("uq_notification_external_message_id", type_="unique")
        batch_op.drop_column("failed_at")
        batch_op.drop_column("read_at")
        batch_op.drop_column("provider_error_code")
        batch_op.drop_column("template_name")
        batch_op.drop_column("external_message_id")
