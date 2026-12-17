# StockFlow AI

Python으로 매장·상품별 최근 30일 판매량과 재고 지표를 계산합니다. 수동 실행하는 n8n 워크플로가 Google Sheets에서 한 매장의 데이터를 읽고 재고 위험도와 권장 발주량을 계산합니다.

발주 검토 대상이나 음수 재고가 있으면 Gemini 분석 의견을 포함한 HTML을 Gotenberg로 PDF 변환한 뒤 Slack에 요약 메시지를 보냅니다. AI 응답 검증에 실패하면 기본 보고서를 생성합니다. PDF는 실행 결과에서 확인하며 Slack에는 요약만 전송합니다.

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
4. **Send a message**에서 Slack API Credential을 연결하고 `YOUR_SLACK_CHANNEL_ID`를 테스트 채널로 지정합니다.
5. 연결과 수신 채널을 확인한 뒤 **Execute workflow**로 실행합니다. 실제 외부 호출과 메시지 발송이 발생할 수 있습니다.

인증 정보는 n8n Credential에만 저장하고 로컬 연결 설정은 Git에 올리지 마세요.
