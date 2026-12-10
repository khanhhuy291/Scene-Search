"""Check the installed ML runtime without downloading model weights."""

import argparse
import importlib.metadata
import json
import platform
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-cuda", action="store_true")
    parser.add_argument("--constraints", type=Path)
    args = parser.parse_args()

    if args.constraints:
        from packaging.requirements import Requirement
        from packaging.utils import canonicalize_name

        pins = {}
        for line in args.constraints.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                requirement = Requirement(line)
                pins[canonicalize_name(requirement.name)] = requirement.specifier
        for distribution in importlib.metadata.distributions():
            name = canonicalize_name(distribution.metadata["Name"])
            if name == "scene-search-p-081":
                continue
            if name not in pins or not pins[name].contains(distribution.version):
                raise RuntimeError(
                    f"Unpinned or mismatched runtime package: {name}=={distribution.version}"
                )

    try:
        importlib.metadata.version("torch")
    except importlib.metadata.PackageNotFoundError:
        if args.require_cuda or args.constraints is None:
            raise
        print(json.dumps({"python": platform.python_version(), "torch": None}, sort_keys=True))
        return

    import torch

    packages = (
        "torch",
        "torchvision",
        "ultralytics",
        "open-clip-torch",
        "transformers",
        "sentence-transformers",
        "av",
        "pillow",
        "celery",
        "httpx",
    )
    versions = {}
    for package in packages:
        try:
            versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            versions[package] = None
    available = torch.cuda.is_available()
    report = {
        "python": platform.python_version(),
        "architecture": platform.machine(),
        "packages": versions,
        "torch_cuda": torch.version.cuda,
        "cuda_available": available,
    }
    if args.require_cuda:
        if not available:
            raise RuntimeError("CUDA is required but unavailable")
        tensor = torch.ones(1, device="cuda")
        if (tensor + tensor).item() != 2:
            raise RuntimeError("CUDA smoke check returned an invalid result")
        report["gpu"] = torch.cuda.get_device_name()
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
