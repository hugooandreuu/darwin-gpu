"""Checks an exported .onnx against the CPU network.  node test/onnx.mjs runs it."""
import json, sys
import numpy as np, onnxruntime as ort

case = json.load(open(sys.argv[1]))
out = ort.InferenceSession(sys.argv[2]).run(["action"], {"observation": np.array(case["x"], np.float32)})[0]
gap = float(np.abs(out - np.array(case["y"])).max())
print(f"onnxruntime {ort.__version__}: largest difference {gap:.1e}")
sys.exit(not gap <= 1e-5)  # a NaN is not a match either
