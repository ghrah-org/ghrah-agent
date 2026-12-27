"""成员版本不符和旧草稿冲突须原样到达项目管理界面。"""

from unittest.mock import AsyncMock

import pytest
from ghrah_kernel.client import RemoteError
from ghrah_kernel.protocol import ErrorRecord

from ghrah_subject.adapters.kernel.agent_management import KernelAgentManagement
from ghrah_subject.entity.common import SubjectError


@pytest.mark.parametrize("code", ["REVISION_CONFLICT", "ABILITY_VERSION_MISMATCH"])
async def test_member_conflict_reaches_project(code):
    caller = AsyncMock()
    caller.call.side_effect = RemoteError(ErrorRecord(code, "请核对授权"))
    with pytest.raises(SubjectError) as failure:
        await KernelAgentManagement(caller, "/agent").call("project_agent_ability_revoke", {})
    assert failure.value.code == code
