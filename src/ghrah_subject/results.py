"""Subject 应用层共用的错误和命令结果。"""

from dataclasses import dataclass

from .entity.common import StorageError, SubjectError

__all__ = ["StorageError", "SubjectError", "Write"]


@dataclass(frozen=True, slots=True)
class Write:
    """应用服务的写入结果与提交事实。"""

    value: dict
    changed: bool
