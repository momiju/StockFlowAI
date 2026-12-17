# StockFlow AI

Python으로 매장·상품별 최근 30일 판매량과 재고 지표를 계산합니다. 수동 실행하는 n8n 워크플로가 Google Sheets에서 한 매장의 데이터를 읽고 재고 위험도와 권장 발주량을 계산합니다.

발주 검토 대상이나 음수 재고가 있으면 Slack 요약 알림과 PDF 생성을 별도 경로로 진행합니다. 요약 전송 오류가 발생해도 보고서 처리를 계속합니다. Gemini 응답 검증에 실패하면 기본 보고서를 생성합니다.

Gotenberg가 생성한 PDF의 파일명과 Reports 폴더를 기준으로 Google Drive에서 휴지통 외부의 파일을 검색합니다.

- 0건이면 PDF를 새로 저장합니다.
- 1건이면 기존 파일 ID로 내용을 업데이트해 순차 재실행 시 중복 저장을 방지합니다.
- 여러 건이거나 검색에 실패하면 저장을 중단합니다.

두 저장 경로 모두 Slack에 상세 보고서 열람 링크를 전송합니다. 수신자는 Drive 열람 권한이 필요합니다.

## 검증 범위

사용자가 로컬 n8n에서 한 매장의 상품 905종을 분석한 결과 발주 검토 대상은 52종, 총 권장 발주량은 59개였습니다. 기존 PDF 업데이트 후 동일한 파일 1개가 유지되었고 Slack 메시지 2건 수신과 링크 열람을 확인했습니다. 신규 생성 경로의 실제 통합 동작과 동시 실행 시 중복 방지는 검증하지 않았습니다.

로컬 회귀 테스트는 Node.js에서 `node --test tests/*.test.js`로 실행합니다. 외부 서비스는 호출하지 않습니다.

## 로컬 실행

Python과 Docker Compose가 필요합니다. 저장소 루트에서 실행하세요.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install pandas numpy
docker compose up -d
```

원본 CSV는 Git에서 제외됩니다. 직접 전처리하려면 아래 두 파일을 준비하고 `scripts/preprocess.py`의 `REFERENCE_DATE`를 확인한 뒤 `python scripts/preprocess.py`를 실행하세요.

- `data/retail_inventory_ml_apl.csv`
- `data/retail_sales_ml_apl.csv`

생성된 `data/processed/inventory_processed.csv`를 헤더와 함께 Google Sheets에 직접 올리세요. 이미 같은 형식의 시트가 있으면 전처리를 생략할 수 있습니다.

## n8n 가져오기와 연결 설정

1. [로컬 n8n](http://localhost:5678)에서 새 워크플로를 열고 **Import from File**로 `workflows/inventory_automation.json`을 가져옵니다.
2. **Get row(s) in sheet**에서 Google Sheets OAuth2 Credential을 선택하거나 새로 만듭니다. 문서와 탭을 다시 선택하거나 `YOUR_SPREADSHEET_ID`와 `YOUR_SHEET_ID`를 바꿉니다. 필터의 `YOUR_STORE_ID`에는 시트의 매장코드를 입력합니다.
3. **Google Gemini Chat Model**에서 Gemini API Credential을 연결합니다.
4. **Search Existing Report**, **Save PDF Report**, **Update PDF Report**에 Google Drive Credential을 연결합니다. 검색 Query String과 저장 Parent Folder의 `YOUR_REPORTS_FOLDER_ID` 두 곳을 동일한 Reports 폴더 ID로 교체하세요. 검색식의 작은따옴표는 유지합니다.
5. **Send Inventory Alert**와 **Share PDF Report**에 Slack API Credential을 연결하고 두 노드의 `YOUR_SLACK_CHANNEL_ID`를 테스트 채널로 지정합니다.
6. 폴더와 수신 채널을 확인하고 **Execute workflow**로 실행합니다. 실제 Drive 파일이 생성 또는 갱신되고 Slack 메시지가 전송될 수 있습니다.

인증 정보는 n8n Credential에만 저장하고 로컬 연결 설정은 Git에 올리지 마세요.
