# Artificial Analysis Intelligence Index -> Discord

Artificial Analysis의 공식 이미지와 차트에 표시된 모델 순위를 가져옵니다.
변경이 감지되면 최신 차트에 순위·점수 변동을 표시해 Discord Webhook으로 전송합니다.

## 동작 방식

1. GitHub Actions가 3시간마다 실행됩니다.
2. `https://artificialanalysis.ai/#intelligence`를 엽니다.
3. Intelligence Index 차트에서 모델 ID, 표시 순서, 표시 점수를 읽고 공식 이미지를 내려받습니다.
4. `.state/last-rankings.json`과 `.state/last-image-reference.png`를 사용해 이전 순위와 정규화한 이미지를 비교합니다.
5. 순위가 바뀌면 차트에서 이전 순위 번호와 현재 막대를 화살표로 연결합니다. 상승은 초록색, 하락은 빨간색으로 표시합니다. 새로 표시된 모델과 점수 변동은 막대에, 차트에서 빠진 모델은 그래프 위에 표시합니다. 막대 좌표를 확인할 수 없는 이미지는 그래프 위에 순위 이동을 텍스트로 표시합니다.
6. Discord 전송이 성공하면 새 비교 기준을 저장소에 커밋합니다. 변경이 없으면 메시지를 보내지 않습니다.

순위는 차트에 표시된 왼쪽부터의 순서이며, 점수는 차트에 표시된 값입니다.

## 설치

### 1. GitHub 저장소 생성

이 폴더의 내용을 GitHub 저장소에 업로드합니다. Private 저장소도 가능합니다.

### 2. Discord Webhook Secret 등록

Repository -> Settings -> Secrets and variables -> Actions -> New repository secret

이름:

`DISCORD_WEBHOOK_URL`

값에는 Discord 채널의 Webhook URL을 넣습니다.

### 3. Actions 쓰기 권한 확인

워크플로가 다음 실행의 비교에 사용할 순위 목록과 기준 이미지를 저장소에 커밋합니다.

Repository -> Settings -> Actions -> General -> Workflow permissions 에서
**Read and write permissions**가 허용되어 있어야 합니다.

워크플로 YAML에도 `permissions: contents: write`가 포함되어 있습니다.

### 4. 최초 테스트

Actions -> `Artificial Analysis Intelligence Index Watch` -> Run workflow

순위 기준이 없는 첫 실행은 현재 차트와 순위 목록을 저장합니다. 기존 기준이 이미지뿐인 경우에도 같은 방식으로 시작합니다. 이후 실행부터 변경 내용이 있을 때 Discord에 알림을 보냅니다.

## 확인 주기 변경

현재는 3시간마다 확인합니다.

`.github/workflows/daily.yml`:

```yaml
- cron: '17 */3 * * *'
```

예시:

- 매시간 17분: `17 * * * *`
- 2시간마다: `17 */2 * * *`
- 6시간마다: `17 */6 * * *`

GitHub Actions 스케줄은 UTC 기준이지만, 여기서는 "몇 시간 간격" 확인이라 시차와 무관합니다.

## 참고

순위와 표시 점수가 그대로여도 이미지 비교에서 변경이 감지되면, 알림 이미지에 순위·점수 변동이 없다고 표시합니다.
