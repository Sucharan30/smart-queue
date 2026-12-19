"""Checkpoint 4 & 5 schema extensions: staff RBAC, audit logs, queue resilience & notification attempts

Revision ID: a94f2b8c1d05
Revises: 6705fa6cbc06
Create Date: 2026-12-16 01:00:00.000000+00:00
"""
from __future__ import annotations

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "a94f2b8c1d05"
down_revision: Union[str, Sequence[str], None] = "6705fa6cbc06"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. staff_users
    op.create_table(
        "staff_users",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("username", sa.String(length=80), nullable=False),
        sa.Column("full_name", sa.String(length=150), nullable=False),
        sa.Column("role", sa.String(length=30), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("clinic_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("department_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["clinic_id"], ["clinics.id"], name="fk_staff_clinic", ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["department_id"], ["departments.id"], name="fk_staff_dept", ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("username", name="uq_staff_username"),
    )
    op.create_index("ix_staff_users_username", "staff_users", ["username"], unique=False)
    op.create_index("ix_staff_users_role", "staff_users", ["role"], unique=False)
    op.create_index("ix_staff_users_clinic_id", "staff_users", ["clinic_id"], unique=False)
    op.create_index("ix_staff_users_department_id", "staff_users", ["department_id"], unique=False)

    # 2. doctor_availability_history
    op.create_table(
        "doctor_availability_history",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("doctor_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("previous_status", sa.String(length=30), nullable=True),
        sa.Column("new_status", sa.String(length=30), nullable=False),
        sa.Column("estimated_delay_minutes", sa.Integer(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("expected_return_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("changed_by_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["doctor_id"], ["doctors.id"], name="fk_doc_hist_doctor", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["changed_by_user_id"],
            ["staff_users.id"],
            name="fk_doc_hist_staff",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_doctor_availability_history_doctor_id",
        "doctor_availability_history",
        ["doctor_id"],
        unique=False,
    )
    op.create_index(
        "ix_doctor_availability_history_created_at",
        "doctor_availability_history",
        ["created_at"],
        unique=False,
    )

    # 3. operational_settings
    op.create_table(
        "operational_settings",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("clinic_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("department_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("grace_period_minutes", sa.Integer(), server_default=sa.text("5"), nullable=False),
        sa.Column("approaching_threshold", sa.Integer(), server_default=sa.text("2"), nullable=False),
        sa.Column(
            "default_consultation_minutes",
            sa.Integer(),
            server_default=sa.text("10"),
            nullable=False,
        ),
        sa.Column(
            "simulate_whatsapp_failure",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column("updated_by_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["clinic_id"], ["clinics.id"], name="fk_ops_clinic", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["department_id"], ["departments.id"], name="fk_ops_dept", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_user_id"],
            ["staff_users.id"],
            name="fk_ops_updated_by",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("clinic_id", "department_id", name="uq_ops_settings_clinic_dept"),
    )
    op.create_index(
        "ix_operational_settings_clinic_id",
        "operational_settings",
        ["clinic_id"],
        unique=False,
    )
    op.create_index(
        "ix_operational_settings_department_id",
        "operational_settings",
        ["department_id"],
        unique=False,
    )

    # 4. notification_attempts
    op.create_table(
        "notification_attempts",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("notification_log_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("attempt_number", sa.Integer(), nullable=False),
        sa.Column("provider", sa.String(length=50), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column(
            "attempted_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["notification_log_id"],
            ["notification_logs.id"],
            name="fk_notif_attempt_log",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_notification_attempts_notification_log_id",
        "notification_attempts",
        ["notification_log_id"],
        unique=False,
    )

    # 5. audit_logs
    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("actor_username", sa.String(length=80), nullable=True),
        sa.Column("actor_role", sa.String(length=30), nullable=True),
        sa.Column("action", sa.String(length=80), nullable=False),
        sa.Column("entity_type", sa.String(length=50), nullable=False),
        sa.Column("entity_id", sa.String(length=80), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("details_json", sa.Text(), nullable=True),
        sa.Column("ip_address", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["actor_user_id"],
            ["staff_users.id"],
            name="fk_audit_actor_user",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_audit_logs_actor_user_id", "audit_logs", ["actor_user_id"], unique=False)
    op.create_index("ix_audit_logs_action", "audit_logs", ["action"], unique=False)
    op.create_index("ix_audit_logs_entity_type", "audit_logs", ["entity_type"], unique=False)
    op.create_index("ix_audit_logs_entity_id", "audit_logs", ["entity_id"], unique=False)
    op.create_index("ix_audit_logs_created_at", "audit_logs", ["created_at"], unique=False)
    op.create_index(
        "ix_audit_entity_action",
        "audit_logs",
        ["entity_type", "entity_id", "created_at"],
        unique=False,
    )

    # 6. departments additive columns
    with op.batch_alter_table("departments") as batch_op:
        batch_op.add_column(
            sa.Column("is_queue_paused", sa.Boolean(), server_default=sa.false(), nullable=False)
        )
        batch_op.add_column(sa.Column("pause_reason", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("paused_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("paused_by_user_id", sa.Uuid(as_uuid=True), nullable=True))
        batch_op.add_column(
            sa.Column("grace_period_minutes", sa.Integer(), server_default=sa.text("5"), nullable=False)
        )
        batch_op.create_foreign_key(
            "fk_departments_paused_by",
            "staff_users",
            ["paused_by_user_id"],
            ["id"],
            ondelete="SET NULL",
        )

    # 7. doctors additive columns
    with op.batch_alter_table("doctors") as batch_op:
        batch_op.add_column(
            sa.Column(
                "availability_status",
                sa.String(length=30),
                server_default=sa.text("'AVAILABLE'"),
                nullable=False,
            )
        )
        batch_op.add_column(sa.Column("availability_reason", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("estimated_delay_minutes", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("expected_return_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("availability_updated_at", sa.DateTime(timezone=True), nullable=True))

    # 8. queue_tokens additive columns
    with op.batch_alter_table("queue_tokens") as batch_op:
        batch_op.add_column(
            sa.Column("priority_level", sa.Integer(), server_default=sa.text("0"), nullable=False)
        )
        batch_op.add_column(sa.Column("priority_reason", sa.Text(), nullable=True))
        batch_op.add_column(
            sa.Column("priority_assigned_by_user_id", sa.Uuid(as_uuid=True), nullable=True)
        )
        batch_op.add_column(sa.Column("priority_assigned_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("queue_entered_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("missed_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("missed_by_user_id", sa.Uuid(as_uuid=True), nullable=True))
        batch_op.add_column(sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("cancellation_reason", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("reentered_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.create_foreign_key(
            "fk_tokens_priority_by",
            "staff_users",
            ["priority_assigned_by_user_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_foreign_key(
            "fk_tokens_missed_by",
            "staff_users",
            ["missed_by_user_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_index(
            "ix_token_priority_order",
            ["department_id", "token_date", "status", "priority_level"],
            unique=False,
        )

    # 9. queue_events additive columns
    with op.batch_alter_table("queue_events") as batch_op:
        batch_op.add_column(sa.Column("reason", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("staff_user_id", sa.Uuid(as_uuid=True), nullable=True))
        batch_op.create_foreign_key(
            "fk_queue_events_staff",
            "staff_users",
            ["staff_user_id"],
            ["id"],
            ondelete="SET NULL",
        )

    # 10. notification_logs additive columns
    with op.batch_alter_table("notification_logs") as batch_op:
        batch_op.add_column(sa.Column("idempotency_key", sa.String(length=150), nullable=True))
        batch_op.add_column(
            sa.Column(
                "provider",
                sa.String(length=50),
                server_default=sa.text("'MOCK_WHATSAPP'"),
                nullable=False,
            )
        )
        batch_op.add_column(
            sa.Column(
                "language",
                sa.String(length=10),
                server_default=sa.text("'en'"),
                nullable=False,
            )
        )
        batch_op.add_column(sa.Column("recipient_masked", sa.String(length=30), nullable=True))
        batch_op.add_column(sa.Column("message_content", sa.Text(), nullable=True))
        batch_op.add_column(
            sa.Column("retry_count", sa.Integer(), server_default=sa.text("0"), nullable=False)
        )
        batch_op.add_column(
            sa.Column("max_retries", sa.Integer(), server_default=sa.text("3"), nullable=False)
        )
        batch_op.add_column(sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.create_unique_constraint("uq_notification_idempotency_key", ["idempotency_key"])
        batch_op.create_index(
            "ix_notification_logs_idempotency_key",
            ["idempotency_key"],
            unique=False,
        )


def downgrade() -> None:
    with op.batch_alter_table("notification_logs") as batch_op:
        batch_op.drop_index("ix_notification_logs_idempotency_key")
        batch_op.drop_constraint("uq_notification_idempotency_key", type_="unique")
        batch_op.drop_column("updated_at")
        batch_op.drop_column("delivered_at")
        batch_op.drop_column("sent_at")
        batch_op.drop_column("next_retry_at")
        batch_op.drop_column("max_retries")
        batch_op.drop_column("retry_count")
        batch_op.drop_column("message_content")
        batch_op.drop_column("recipient_masked")
        batch_op.drop_column("language")
        batch_op.drop_column("provider")
        batch_op.drop_column("idempotency_key")

    with op.batch_alter_table("queue_events") as batch_op:
        batch_op.drop_constraint("fk_queue_events_staff", type_="foreignkey")
        batch_op.drop_column("staff_user_id")
        batch_op.drop_column("reason")

    with op.batch_alter_table("queue_tokens") as batch_op:
        batch_op.drop_index("ix_token_priority_order")
        batch_op.drop_constraint("fk_tokens_missed_by", type_="foreignkey")
        batch_op.drop_constraint("fk_tokens_priority_by", type_="foreignkey")
        batch_op.drop_column("reentered_at")
        batch_op.drop_column("cancellation_reason")
        batch_op.drop_column("cancelled_at")
        batch_op.drop_column("missed_by_user_id")
        batch_op.drop_column("missed_at")
        batch_op.drop_column("queue_entered_at")
        batch_op.drop_column("priority_assigned_at")
        batch_op.drop_column("priority_assigned_by_user_id")
        batch_op.drop_column("priority_reason")
        batch_op.drop_column("priority_level")

    with op.batch_alter_table("doctors") as batch_op:
        batch_op.drop_column("availability_updated_at")
        batch_op.drop_column("expected_return_at")
        batch_op.drop_column("estimated_delay_minutes")
        batch_op.drop_column("availability_reason")
        batch_op.drop_column("availability_status")

    with op.batch_alter_table("departments") as batch_op:
        batch_op.drop_constraint("fk_departments_paused_by", type_="foreignkey")
        batch_op.drop_column("grace_period_minutes")
        batch_op.drop_column("paused_by_user_id")
        batch_op.drop_column("paused_at")
        batch_op.drop_column("pause_reason")
        batch_op.drop_column("is_queue_paused")

    op.drop_table("audit_logs")
    op.drop_table("notification_attempts")
    op.drop_table("operational_settings")
    op.drop_table("doctor_availability_history")
    op.drop_table("staff_users")
