from __future__ import annotations
import uuid
from datetime import datetime
from typing import Optional
from sqlalchemy import String, Text, Boolean, Integer, DateTime, ForeignKey, func, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.database import Base


class Doctor(Base):
    __tablename__ = "doctors"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    clinic_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True
    )
    department_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("departments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    is_available: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    # Checkpoint 4 Doctor Availability & Delay Management
    availability_status: Mapped[str] = mapped_column(
        String(30), default="AVAILABLE", nullable=False
    )  # AVAILABLE, DELAYED, UNAVAILABLE, ON_BREAK
    availability_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    estimated_delay_minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    expected_return_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    availability_updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    # Relationships
    clinic = relationship("Clinic", back_populates="doctors")
    department = relationship("Department", back_populates="doctors")
    tokens = relationship("QueueToken", back_populates="doctor")
    availability_history = relationship(
        "DoctorAvailabilityHistory",
        back_populates="doctor",
        cascade="all, delete-orphan",
        order_by="DoctorAvailabilityHistory.created_at.desc()",
    )
