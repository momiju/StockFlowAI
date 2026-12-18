# StockFlow AI

유통 매장의 재고 확인부터 발주 검토 요청 등록까지 연결한 **과거 데이터 기반 업무자동화 데모**입니다. Python으로 준비한 매장별 재고를 n8n이 분석하고, 담당자는 Slack에서 요약과 PDF를 확인한 뒤 Google Sheets에서 검토 결과를 기록합니다. 실제 발주 확정과 공급업체 주문 전송은 구현하지 않았습니다.

## 개발 배경과 업무 흐름

담당자가 재고표와 판매 내역을 매번 대조하면 발주 후보를 찾은 뒤에도 보고서 작성, 공유, 검토 목록 복사 작업이 남습니다. 같은 기준일의 자료를 다시 처리할 때는 기존 검토 결과를 덮어쓸 위험도 있습니다.

| 업무 | 수동 처리 | StockFlow AI |
|---|---|---|
| 재고 확인 | 재고와 판매 이력 대조 | 전처리한 시트에서 한 매장을 조회하고 위험도 분류 |
| 발주 검토 | 상품별 재주문점과 발주량 계산 | 규칙으로 수량을 계산하고 신규 요청만 시트에 추가 |
| 보고서 | 수치 정리, 문서 작성 및 배포 | Gemini 해석을 포함한 PDF를 Drive에 저장하고 Slack에 공유 |
| 담당자 검토 | 별도 목록에서 진행 상황 대조 | 기존 요청의 승인 상태와 승인 수량을 유지하며 검토 |

## 시스템 구성

Python(pandas, NumPy)은 CSV를 전처리합니다. n8n의 JavaScript 노드는 수치를 계산하고 Google Sheets, Gemini, Slack Block Kit, Google Drive를 연결합니다. Docker Compose로 n8n과 HTML을 PDF로 렌더링하는 Gotenberg를 실행합니다.

```mermaid
flowchart TD
    CSV[재고 및 판매 CSV] --> Python[Python 전처리]
    Python --> Result[전처리 CSV]
    Result -. 수동 업로드 .-> Sheets[(Google Sheets 재고 탭)]
    Manual[수동 실행] --> Read[매장별 조회]
    Timer[매일 09시 한국 시간] --> Read
    Sheets --> Read
    Read --> Analyze[재고 분류 및 권장량 계산]
    Analyze --> Summary[집계 및 우선순위 선정]
    Summary --> Action{발주 대상 또는 음수 재고}
    Action -->|있음| AI[Gemini 분석 및 응답 검증]
    Action -->|없음| End[보고 경로 종료]
    AI --> Format[메시지 및 보고서 데이터 구성]
    Format --> Alert[Slack 요약]
    Format --> HTML[HTML 작성 및 파일 변환]
    HTML --> PDF[Gotenberg PDF]
    PDF --> Search[Drive 검색 및 PDF 바이너리 복원]
    Search --> Exists{검색 결과}
    Exists -->|0건| Upload[신규 저장]
    Exists -->|1건| Update[기존 ID로 업데이트]
    Exists -->|중복 또는 오류| Stop[저장 중단]
    Upload --> Share[Slack 열람 링크]
    Update --> Share
    Analyze --> Prepare[발주 후보와 요청 ID 생성]
    Prepare --> Existing[기존 발주 요청 조회]
    Existing --> Filter[기존 ID 제외]
    Filter -->|신규만| Orders[(PurchaseOrders 행 추가)]
    Orders --> Review[담당자 검토 및 수량 입력]
```

### 전처리와 재고 관리 지표

`scripts/preprocess.py`는 기준일에 유효한 재고를 선택하고 음수 원본을 보존하면서 계산용 가용재고를 0 이상으로 제한합니다. 기준일을 포함한 최근 30일의 판매와 반품을 분리해 매장·상품별로 집계하고 재고와 일대일로 병합합니다. 거래가 없는 상품의 판매량은 0으로 채우고 거래 여부를 별도로 남깁니다.

| 지표 | 현재 계산 규칙 |
|---|---|
| 일평균 판매량 | 30일 총판매량 ÷ 30. 반품량과 순판매량은 별도 집계 |
| 재고 소진 예상 일수 | 가용재고 ÷ 일평균 판매량. 판매량이 0이면 비움 |
| 안전재고 | 일평균 판매량 × 3일을 올림 |
| 재주문점 | 일평균 판매량 × 7일에 안전재고를 더해 올림 |
| 목표재고 | 일평균 판매량 × 14일에 안전재고를 더해 올림 |

JavaScript는 이상 재고, 최근 판매 없음, 품절, 재고 부족, 정상 순으로 판정합니다. 판매 이력이 있는 품절 상품에는 목표재고를, 재주문점 이하 상품에는 목표재고와 가용재고의 차이를 0 이상으로 제한한 수량을 권장합니다. 재고 부족으로 분류되어도 권장량이 0이면 발주 요청에서 제외합니다.

### 보고서 생성과 공유

- JavaScript가 수치와 상품 순위를 확정합니다. Gemini는 집계값을 바탕으로 상황 해석, 위험 요인, 조치 사항만 작성합니다. JSON 검증에 실패하면 기본 보고서에 실패 여부를 표시합니다.
- Slack 요약에는 우선 상품 최대 3개, PDF에는 최대 10개를 표시합니다. 요약 전송과 PDF 생성을 분리해 요약 전송 오류가 발생해도 계속 진행하도록 설정했습니다.
- Drive에서 Reports 폴더와 동일한 파일명(`inventory_report_{매장}_{기준일}.pdf`)을 기준으로 휴지통 항목을 제외하고 검색합니다. 0건이면 업로드하고 1건이면 해당 ID로 내용을 교체합니다. 검색 오류, 중복 파일, PDF 누락 시 저장을 중단합니다.
- 두 저장 경로 모두 Slack에 열람 링크를 보냅니다. 수신자에게 Drive 열람 권한이 있어야 합니다.

### 발주 검토 요청과 승인 정보 보존

1. **Prepare Purchase Orders**가 전체 분석 결과에서 `needs_order`가 참이고 권장량이 양수인 상품을 선택합니다. `request_id`는 `기준일_매장코드_상품코드`입니다. 필수 키 누락이나 실행 내 중복이 있으면 중단합니다.
2. **Get Existing Purchase Orders**가 기존 요청을 한 번 조회합니다. 빈 시트에서도 후속 검사가 실행되도록 설정했습니다.
3. **Filter New Purchase Orders**가 기존 ID를 제외합니다. 조회 오류, 잘못된 행, 기존 ID 중복은 저장 전에 오류로 처리합니다.
4. **Save Purchase Orders**는 신규 행만 `PENDING` 상태로 추가합니다. 담당자가 `review_status`, `approved_order_qty`, `reviewer`, `reviewed_at`, `memo`를 입력합니다. 같은 ID가 다시 들어와도 기존 행과 승인 정보는 갱신하지 않습니다.

## 로컬 실행

Python, Docker Compose, 테스트용 Node.js가 필요합니다. 저장소 루트에서 실행합니다.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install pandas numpy
docker compose up -d
```

원본 데이터와 인증 정보는 저장소에서 제외됩니다. `data/retail_inventory_ml_apl.csv`와 `data/retail_sales_ml_apl.csv`를 준비하고 스크립트의 `REFERENCE_DATE`를 데이터 기간에 맞춥니다.

```sh
python scripts/inspect_data.py
python scripts/preprocess.py
```

전처리는 `data/processed/inventory_processed.csv`를 덮어씁니다. 이 파일을 헤더와 함께 Google Sheets 재고 탭에 직접 올립니다. 같은 문서에 **PurchaseOrders** 탭을 만들고 아래 헤더를 첫 행에 넣습니다. 식별자와 기준일은 원래 문자열이 유지되도록 설정하고 재고 탭에는 한 기준일의 데이터만 유지합니다.

**재고 탭**

```csv
store_id,product_id,product_name,category,supplier,current_stock,available_stock,stock_anomaly,gross_sales_30d,return_qty_30d,net_sales_30d,avg_daily_sales,has_recent_transactions,days_of_supply,safety_stock,reorder_point,target_stock,reference_date
```

**PurchaseOrders 탭**

```csv
request_id,reference_date,store_id,product_id,product_name,category,supplier,current_stock,avg_daily_sales,reorder_point,target_stock,risk_level,recommended_order_qty,review_status,approved_order_qty,reviewer,reviewed_at,memo,created_at,updated_at
```

### n8n 연결 및 예약

[로컬 n8n](http://localhost:5678)에서 새 워크플로를 만들고 **Import from File**로 `workflows/inventory_automation.json`을 가져옵니다. 기본 상태는 비활성입니다. 인증은 각 노드에서 n8n Credential을 선택하거나 새로 등록합니다.

| 연결 | 노드와 설정 |
|---|---|
| Google Sheets OAuth2 | 재고 조회와 발주 조회·저장 세 노드에 같은 `YOUR_SPREADSHEET_ID`를 설정합니다. 재고 조회에는 `YOUR_SHEET_ID`와 필터 `YOUR_STORE_ID`를 지정합니다. |
| 발주 요청 탭 | Get Existing Purchase Orders와 Save Purchase Orders의 `YOUR_PURCHASE_ORDERS_SHEET_ID`에 같은 PurchaseOrders 탭 ID를 넣습니다. 저장 노드의 자동 매핑과 헤더를 확인합니다. |
| Gemini API | Google Gemini Chat Model에 Credential을 연결합니다. |
| Google Drive | 검색·신규 저장·업데이트 노드에 읽기와 쓰기가 가능한 Credential을 연결합니다. 검색 Query String과 저장 Parent Folder의 `YOUR_REPORTS_FOLDER_ID`를 같은 폴더 ID로 교체하고 검색식의 작은따옴표를 유지합니다. |
| Slack API | Send Inventory Alert와 Share PDF Report에 Credential을 연결하고 `YOUR_SLACK_CHANNEL_ID`를 테스트 채널로 교체합니다. |

먼저 테스트용 시트·폴더·채널에서 수동 실행합니다. 실행하면 외부 API 요청, 행 추가, 파일 갱신과 메시지 전송이 발생할 수 있습니다. 정기 실행은 Schedule Trigger의 매일 **09:00**과 워크플로 시간대 **Asia/Seoul**을 확인한 뒤 저장하고 게시·활성화합니다. 예약 실행은 시트 조회부터 시작하므로 CSV 전처리와 시트 갱신은 별도로 수행해야 합니다.

## 테스트 및 실행 검증

```sh
python3 -m json.tool workflows/inventory_automation.json > /dev/null
node --test tests/*.test.js
```

로컬 테스트는 외부 API 없이 합성 데이터로 재고 계산, AI 오류 처리, PDF 분기, Slack 표현식, 발주 중복 및 승인 정보 보존을 검증합니다.

### 과거 데이터 데모에서 확인한 결과

| 항목 | 관측 결과 |
|---|---|
| 원본 | 재고 284,755행, 판매 125,751행 |
| 전처리 결과 | 40개 매장, 재고 22,701행 |
| 데모 범위 | STR-1308 매장, 2026-04-24 기준 재고 905종 |
| 발주 검토 | 품절 7종과 재고 부족 45종으로 총 52종, 권장량 59개 |
| 최초 요청 저장 | 52건, 중복 요청 ID 0건 |
| 보고서 공유 | 기존 PDF 업데이트 후 동일 파일 1개 유지, Slack 메시지 2건 수신 및 링크 열람 확인 |
| 정기 실행 테스트 | 2026-12-18 10:18:07 자동 실행 성공. 해당 실행의 전체 처리 시간은 19.882초 |

10:18:07은 테스트 당시 실행 기록입니다. 배포용 예약 시각은 매일 오전 9시입니다. 19.882초는 단일 실행 관측값으로 평균 처리 시간이나 업무시간 절감률을 나타내지 않습니다.

## 한계와 향후 개선

- 현재 한 번에 한 매장의 과거 데이터를 처리합니다. 데이터 갱신 자동화, 최신성 검사와 다중 매장 분리가 필요합니다.
- 파일 검색과 요청 ID 비교는 순차 재실행을 대상으로 합니다. 동시 실행 시 중복 방지와 신규 PDF 업로드 분기의 실제 통합 동작은 추가 검증이 필요합니다.
- 동일 ID의 권장량이 바뀌어도 기존 행을 유지합니다. 재검토 이력 관리, 입고 예정량 반영, 상품별 리드타임 적용을 향후 과제로 둡니다.
