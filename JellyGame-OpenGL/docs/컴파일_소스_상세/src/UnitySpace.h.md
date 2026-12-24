# UnitySpace.h — Unity 좌표계와 카메라 상대 입력

[현재 소스](../../../src/UnitySpace.h)

## 변환 규칙

Unity의 +Z 전방을 런타임의 -Z로 바꿉니다. `ConvertVector()`는 z를 반사하고, `ConvertRotation()`은 GLM w·x·y·z 순서에서 x와 y 부호를 바꿉니다. `ConvertMatrix()`는 z 반사 행렬을 변환 행렬 양쪽에 곱합니다. 메시 접선의 xyz와 w 부호를 조정하며, 같은 반사 때문에 `ConvertTriangles()`가 각 삼각형의 두 번째와 세 번째 색인을 바꿉니다. [좌표·면 방향 변환](../../../src/UnitySpace.h#L9)

## 모델과 입력

`MakeTransform()`은 런타임 좌표의 이동·회전·배율로 T·R·S 행렬을 조립합니다. `ReversesWinding()`은 모델 선형 부분의 행렬식이 음수인지 확인하므로 메시 원본의 좌표 반사와 인스턴스의 추가 반사 효과를 구분할 수 있습니다. [모델 변환](../../../src/UnitySpace.h#L40)

`CameraInput()`은 원본 카메라 회전을 변환하고 오른쪽(+X)과 전방(-Z)을 지면에 각각 투영하여 정규화합니다. 거의 수직인 축은 0으로 두고 플레이어 입력 축을 곱한 합을 반환합니다. 최종 이동 방향 정규화는 `PlayerMotor::Update()`에서 수행합니다. [입력 변환](../../../src/UnitySpace.h#L51) · [이동 구현](PlayerMotor.cpp.md)
