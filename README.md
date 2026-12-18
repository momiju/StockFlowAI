# StockFlow AI

**AI 활용 재고 분석 및 발주 검토 업무 자동화 시스템**

판매 및 재고 데이터를 기반으로 상품별 재고 위험도를 분석하고, 권장 발주량 산출부터 발주 검토 목록 생성 및 보고서 공유까지 자동화합니다.

Python으로 데이터를 전처리하고, n8n을 통해 재고 분석과 발주 검토 목록 생성을 수행합니다. Gemini를 활용한 분석 보고서는 PDF로 생성하여 Google Drive에 저장하고 Slack으로 공유합니다.

## 개발 배경과 업무 흐름

유통업에서는 상품별 판매량과 현재 재고를 확인하고, 재고 부족 상품의 발주 필요 여부를 검토하는 업무가 반복적으로 발생합니다.

이러한 과정에서 재고 확인, 발주 검토 목록 작성 및 보고서 공유에 필요한 반복 작업을 줄이고, 담당자가 발주 여부와 수량 검토에 집중할 수 있도록 개발했습니다.

| 업무 | 수동 처리 | StockFlow AI |
|---|---|---|
| 재고 확인 | 재고와 판매 이력 대조 | 매장별 재고 데이터 조회 및 위험도 분류 |
| 발주 검토 | 상품별 재주문점 및 발주량 계산 | 권장 발주량 산출 및 신규 발주 검토 요청 등록 |
| 보고서 작성 | 분석 결과 정리 및 문서 작성 | Gemini 기반 분석 보고서 및 PDF 자동 생성 |
| 보고서 공유 | 담당자에게 보고서 전달 | Google Drive 저장 및 Slack 알림 |
| 승인 관리 | 발주 검토 목록 및 진행 상황 관리 | 기존 승인 정보 유지 및 Google Sheets 검토 상태 관리 |

## 시스템 구성

Python(Pandas, NumPy)을 활용해 판매 및 재고 데이터를 전처리합니다. n8n의 JavaScript 노드에서 재고 위험도와 권장 발주량을 산출하고, Google Sheets, Gemini, Slack 및 Google Drive를 연동하여 업무자동화 워크플로를 구성했습니다.

n8n과 PDF 변환에 사용하는 Gotenberg는 Docker Compose를 통해 실행합니다.

```mermaid
flowchart TD
    CSV[재고 및 판매 CSV] --> Python[Python 전처리]
    Python --> Result[전처리 CSV]
    Result -. 수동 업로드 .-> Sheets[(Google Sheets 재고 탭)]
    Manual[수동 실행] --> Read[매장별 조회]
    Timer[매일 오전 9시] --> Read
    Sheets --> Read
    Read --> Analyze[재고 분류 및 권장 발주량 산출]
    Analyze --> Summary[집계 및 우선순위 선정]
    Summary --> Action{발주 대상 또는 음수 재고}
    Action -->|있음| AI[Gemini 분석 및 응답 검증]
    Action -->|없음| End[보고 경로 종료]
    AI --> Format[메시지 및 보고서 데이터 구성]
    Format --> Alert[Slack 요약 알림]
    Format --> HTML[HTML 보고서 생성]
    HTML --> PDF[Gotenberg PDF 변환]
    PDF --> Search[Drive 검색 및 PDF 바이너리 복원]
    Search --> Exists{검색 결과}
    Exists -->|0건| Upload[신규 저장]
    Exists -->|1건| Update[기존 파일 갱신]
    Exists -->|중복 또는 오류| Stop[저장 중단]
    Upload --> Share[Slack 보고서 링크 공유]
    Update --> Share
    Analyze --> Prepare[발주 후보 및 요청 ID 생성]
    Prepare --> Existing[기존 발주 요청 조회]
    Existing --> Filter[기존 요청 ID 제외]
    Filter -->|신규만| Orders[(PurchaseOrders 행 추가)]
    Orders --> Review[담당자 검토 및 수량 입력]
```

### 전처리와 재고관리 지표

`scripts/preprocess.py`에서 분석 기준일에 유효한 재고 정보를 추출하고, 최근 30일간의 판매량과 반품 수량을 매장별·상품별로 집계합니다.

판매 및 재고 데이터는 매장코드와 상품코드를 기준으로 일대일 병합합니다. 음수 재고의 원본 값은 유지하되 재고 계산에 사용하는 가용재고는 0 이상으로 제한합니다.

거래 이력이 없는 상품의 판매량은 0으로 처리하고, 최근 거래 여부는 별도로 관리합니다.

| 지표 | 계산 방식 |
|---|---|
| 일평균 판매량 | 최근 30일 총판매량 ÷ 30 |
| 재고 소진 예상 일수 | 가용재고 ÷ 일평균 판매량 |
| 안전재고 | 일평균 판매량 × 3일, 올림 |
| 재주문점 | 일평균 판매량 × 7일 + 안전재고, 올림 |
| 목표재고 | 일평균 판매량 × 14일 + 안전재고, 올림 |

판매량이 0인 상품의 재고 소진 예상 일수는 비워 두며, 반품량과 순판매량은 별도로 집계합니다.

재고 상태는 음수 재고, 최근 판매량 없음, 품절, 재고 부족, 정상 순서로 판정합니다.

판매량이 있는 품절 상품은 목표재고를 권장 발주량으로 설정하고, 재고 부족 상품은 목표재고와 가용재고의 차이를 기준으로 권장 발주량을 산출합니다.

권장 발주량이 0인 상품은 발주 검토 대상에서 제외합니다.

### 보고서 생성 및 공유

- 재고 위험도, 권장 발주량 및 상품별 우선순위는 JavaScript에서 산출하며, Gemini는 분석 결과를 바탕으로 재고 현황, 위험 요인 및 담당자 확인 사항을 작성합니다.
- Gemini 응답의 JSON 형식을 검증하고, 검증에 실패하면 기본 보고서를 생성하여 실패 여부를 표시합니다.
- Slack 요약 알림에는 우선 발주 검토 상품 최대 3종, PDF 상세 보고서에는 최대 10종을 표시합니다. Slack 요약 전송과 PDF 생성 경로를 분리하여 요약 전송 오류가 PDF 생성에 영향을 주지 않도록 구성했습니다.
- HTML 보고서는 Gotenberg를 통해 PDF로 변환하고, Google Drive의 Reports 폴더에 저장합니다.

보고서 파일명은 매장코드와 분석 기준일을 기준으로 생성합니다.

```text
inventory_report_{매장}_{기준일}.pdf
```

동일한 폴더에서 해당 파일명을 기준으로 휴지통에 있는 파일을 제외하고 검색합니다. 기존 보고서가 존재하면 파일 ID를 유지한 채 내용을 갱신하며, 존재하지 않으면 신규 파일을 생성합니다.

검색 오류, 중복 파일 또는 PDF 데이터 누락이 발생하면 저장을 중단합니다.

저장된 보고서의 열람 링크는 Slack으로 전달하며, 수신자에게 해당 Google Drive 파일의 열람 권한이 필요합니다.

### 발주 검토 요청 및 승인 정보 관리

발주 검토 대상 상품은 Google Sheets의 `PurchaseOrders` 탭에서 관리합니다.

1. **Prepare Purchase Orders**

   `needs_order`가 참이고 권장 발주량이 양수인 상품을 추출합니다. 분석 기준일, 매장코드, 상품코드를 조합한 `request_id`를 생성하며, 필수 식별자 누락 또는 중복 요청 ID가 확인되면 실행을 중단합니다.

2. **Get Existing Purchase Orders**

   Google Sheets에서 기존 발주 요청을 한 번 조회합니다. 빈 시트에서도 후속 검사가 실행되도록 구성했습니다.

3. **Filter New Purchase Orders**

   기존 요청 ID와 비교하여 신규 발주 요청만 추출합니다. 조회 오류, 잘못된 행 또는 기존 요청 ID 중복은 저장 전에 처리합니다.

4. **Save Purchase Orders**

   신규 요청을 `PENDING` 상태로 등록합니다. 동일한 요청 ID가 존재하면 기존 행을 유지하여 담당자가 입력한 승인 정보가 변경되지 않도록 처리합니다.

담당자는 `review_status`, `approved_order_qty`, `reviewer`, `reviewed_at`, `memo` 항목을 통해 발주 검토 결과를 관리할 수 있습니다.

실제 발주 확정 및 공급업체 주문 전송 기능은 프로젝트 범위에 포함하지 않습니다.

## 로컬 실행

Python, Docker Compose, 테스트용 Node.js가 필요합니다. 프로젝트 루트 디렉터리에서 실행합니다.

### 환경 설정

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install pandas numpy
docker compose up -d
```

### 데이터 준비 및 전처리

[Mendeley Data](https://data.mendeley.com/datasets/27x8mjm8k4/1)의 판매 및 재고 데이터셋을 사용합니다.

원본 데이터는 다음 경로에 저장합니다.

```text
data/
├── retail_inventory_ml_apl.csv
└── retail_sales_ml_apl.csv
```

`scripts/preprocess.py`의 `REFERENCE_DATE`를 데이터 기간에 맞게 설정한 후 전처리를 실행합니다.

```bash
python scripts/inspect_data.py
python scripts/preprocess.py
```

전처리 결과는 다음 경로에 저장됩니다.

```text
data/processed/inventory_processed.csv
```

### Google Sheets 설정

전처리한 CSV 파일을 헤더와 함께 Google Sheets 재고 탭에 업로드합니다.

동일한 스프레드시트에 `PurchaseOrders` 탭을 생성하고 아래 헤더를 첫 번째 행에 입력합니다.

식별자와 기준일은 원래 문자열 형식을 유지하도록 설정하며, 재고 탭에는 한 기준일의 데이터를 유지합니다.

**Inventory 탭**

```csv
store_id,product_id,product_name,category,supplier,current_stock,available_stock,stock_anomaly,gross_sales_30d,return_qty_30d,net_sales_30d,avg_daily_sales,has_recent_transactions,days_of_supply,safety_stock,reorder_point,target_stock,reference_date
```

**PurchaseOrders 탭**

```csv
request_id,reference_date,store_id,product_id,product_name,category,supplier,current_stock,avg_daily_sales,reorder_point,target_stock,risk_level,recommended_order_qty,review_status,approved_order_qty,reviewer,reviewed_at,memo,created_at,updated_at
```

### n8n 연결 및 예약

[로컬 n8n](http://localhost:5678)에 접속하여 새 워크플로를 생성하고, Import 기능을 통해 `workflows/inventory_automation.json`을 가져옵니다.

각 노드에서 필요한 Credential을 등록하거나 기존 Credential을 연결합니다.

| 연결 | 설정 |
|---|---|
| Google Sheets OAuth2 | 재고 조회, 발주 조회 및 저장 노드에 동일한 `YOUR_SPREADSHEET_ID` 설정 후 재고 조회 노드에 `YOUR_SHEET_ID`, `YOUR_STORE_ID` 지정 |
| 발주 요청 탭 | Get Existing Purchase Orders와 Save Purchase Orders에 동일한 `YOUR_PURCHASE_ORDERS_SHEET_ID` 설정 및 자동 컬럼 매핑 확인 |
| Gemini API | Google Gemini Chat Model에 Credential 연결 |
| Google Drive | 검색, 신규 저장 및 업데이트 노드에 Credential 연결 후 `YOUR_REPORTS_FOLDER_ID` 설정 |
| Slack API | Send Inventory Alert와 Share PDF Report에 Credential 연결 후 `YOUR_SLACK_CHANNEL_ID` 설정 |

Google Drive 검색 Query String과 저장 Parent Folder에는 동일한 폴더 ID를 지정하며, 검색식의 작은따옴표를 유지합니다.

원본 데이터, API Key, 인증 토큰 및 실제 외부 서비스 리소스 ID는 Git 저장소에 포함하지 않습니다.

테스트용 Google Sheets, Google Drive 폴더 및 Slack 채널을 사용하여 먼저 수동 실행합니다.

정기 실행은 Schedule Trigger에서 다음과 같이 설정합니다.

- 실행 주기: 매일
- 실행 시간: 09:00
- Timezone: Asia/Seoul

워크플로를 저장하고 게시하면 지정된 시간에 자동으로 실행됩니다.

예약 실행은 Google Sheets의 재고 데이터 조회부터 시작하므로, 새로운 CSV 데이터의 전처리와 시트 업데이트는 별도로 수행합니다.

## 테스트 및 실행 결과

### 테스트

워크플로 JSON 유효성 검사 및 로컬 테스트를 실행합니다.

```bash
python3 -m json.tool workflows/inventory_automation.json > /dev/null
node --test tests/*.test.js
```

- 재고 위험도 분류 및 권장 발주량 계산
- Gemini 응답 검증 및 오류 처리
- PDF 신규 저장 및 기존 파일 갱신 분기
- Slack 메시지 및 표현식 검증
- 발주 요청 중복 등록 방지
- 기존 발주 승인 정보 보존

외부 API 호출 없이 합성 데이터를 활용한 로컬 테스트를 수행했으며, 전체 38개의 테스트를 통과했습니다.

### 실행 결과

STR-1308 매장의 2026-04-24 기준 재고 데이터를 활용하여 워크플로를 실행했습니다.

| 항목 | 실행 결과 |
|---|---|
| 원본 데이터 | 재고 284,755행, 판매 125,751행 |
| 전처리 결과 | 40개 매장, 22,701행 |
| 재고 분석 대상 | STR-1308 매장, 905종 |
| 발주 검토 대상 | 52종 (품절 7종, 재고 부족 45종) |
| 총 권장 발주량 | 59개 |
| 최초 발주 요청 등록 | 52건 |
| 중복 요청 ID | 0건 |
| PDF 보고서 | 기존 파일 갱신 및 동일 파일 1개 유지 |
| Slack 알림 | 요약 알림 및 상세 보고서 링크 수신 |
| 예약 실행 처리 시간 | 19.882초 |

예약 실행을 통해 재고 분석, 발주 검토 목록 관리 및 보고서 공유 워크플로의 정상 동작을 확인했습니다.

처리 시간은 2026-12-18 예약 실행 테스트 1회의 측정 결과입니다.

PDF 신규 저장 분기는 로컬 테스트로 검증했으며, 실제 외부 서비스 연동에서는 기존 파일 갱신 및 보고서 링크 공유를 확인했습니다.

## 향후 개선 방향

- 판매 및 재고 데이터 수집·갱신 과정 자동화
- 다중 매장 재고 분석 및 통합 보고서 생성
- 상품별 리드타임 및 입고 예정 수량을 반영한 발주량 산출
- 권장 발주량 변경에 따른 재검토 및 승인 이력 관리
- ERP 등 기존 재고·발주 관리 시스템 연동
- 동시 실행 환경에서의 중복 저장 및 등록 방지 로직 고도화