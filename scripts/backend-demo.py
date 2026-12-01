"""Create one synthetic persisted request through the real worker HTTP adapter."""

import os
from uuid import uuid4

from caregate_agent.backend import BackendClient
from caregate_agent.contracts import (
    CallCreate,
    CheckpointRequest,
    ConfirmRequest,
    SubmitRequest,
)

client = BackendClient(
    os.environ.get("CAREGATE_API_URL", "http://127.0.0.1:3001"),
    os.environ.get("CAREGATE_WORKER_TOKEN", "caregate-worker-clinic_001-local-demo-only"),
)
call_id, generation, request_id = (str(uuid4()) for _ in range(3))
state = client.create_call(
    CallCreate(
        contract_version="0.2.0",
        surgery_id="clinic_001",
        call_id=call_id,
        generation_id=generation,
        synthetic_only=True,
    ),
    str(uuid4()),
)
state = client.checkpoint(
    call_id,
    CheckpointRequest.model_validate(
        {
            "contract_version": "0.2.0",
            "generation_id": generation,
            "expected_revision": state["revision"],
            "status": "ACTIVE",
            "escalation_locked": False,
            "recovery_consent": False,
            "requests": [
                {
                    "request_id": request_id,
                    "intent": "APPOINTMENT",
                    "fields": {
                        "patient_name": "Demo Patient",
                        "callback_id": "DEMO-LOCAL001",
                        "preferred_day": None,
                    },
                }
            ],
        }
    ),
    str(uuid4()),
)
state = client.confirm(
    request_id,
    ConfirmRequest.model_validate(
        {
            "contract_version": "0.2.0",
            "generation_id": generation,
            "expected_revision": state["revision"],
            "caller_confirmed": True,
        }
    ),
    str(uuid4()),
)
state = client.submit(
    SubmitRequest.model_validate(
        {
            "contract_version": "0.2.0",
            "generation_id": generation,
            "expected_revision": state["revision"],
            "request_id": request_id,
        }
    ),
    str(uuid4()),
)
print(
    {
        "call_id": call_id,
        "request_id": request_id,
        "status": state["request_status"],
        "booked": False,
    }
)
