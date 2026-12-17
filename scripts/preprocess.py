import pandas as pd
import numpy as np
from pathlib import Path

# 1. 프로젝트 경로 설정
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"

# 2. 원본 데이터 불러오기
inventory = pd.read_csv(
    DATA_DIR / "retail_inventory_ml_apl.csv",
    low_memory=False
)

sales = pd.read_csv(
    DATA_DIR / "retail_sales_ml_apl.csv",
    low_memory=False
)

# 3. 분석 기준일 설정
REFERENCE_DATE = "2026-04-24"

# 4. 불필요한 컬럼 제거
sales = sales.drop(columns=["Reason of Return"])

# 5. 기준일에 유효한 재고 데이터 추출
inventory = inventory[
    (inventory["Start Date"] <= REFERENCE_DATE)
    & (inventory["End Date"] >= REFERENCE_DATE)
].copy()

# 6. 재고 이상 여부 표시
inventory["stock_anomaly"] = (
    inventory["Qty on hand"] < 0
)

# 7. 계산용 재고 수량 생성
inventory["available_stock"] = (
    inventory["Qty on hand"].clip(lower=0)
)

# 8. 판매량과 반품량 분리
sales["gross_sales_qty"] = np.where(
    sales["Is Return"] == 0,
    sales["Qty Sold"],
    0
)

sales["return_qty"] = np.where(
    sales["Is Return"] == 1,
    sales["Qty Sold"].abs(),
    0
)

sales["net_sales_qty"] = (
    sales["gross_sales_qty"] - sales["return_qty"]
)

# 9. 전처리 결과 확인
print("\n===== 재고 데이터 정제 결과 =====")
print("데이터 크기:", inventory.shape)

print(
    inventory[
        [
            "Store",
            "Product No",
            "Qty on hand",
            "available_stock",
            "stock_anomaly"
        ]
    ].head(10)
)

print("\n===== 판매 데이터 정제 결과 =====")
print("데이터 크기:", sales.shape)

print(
    sales[
        [
            "Is Return",
            "Qty Sold",
            "gross_sales_qty",
            "return_qty",
            "net_sales_qty"
        ]
    ].head(10)
)

print("\n===== 재고 이상 여부 =====")
print(inventory["stock_anomaly"].value_counts())

# 10. 판매 데이터 날짜 타입 변환
sales["Transaction Date"] = pd.to_datetime(
    sales["Transaction Date"]
)

# 11. 최근 30일 분석 기간 설정
reference_date = pd.Timestamp(REFERENCE_DATE)
start_date = reference_date - pd.Timedelta(days=29)

# 12. 최근 30일 판매 데이터 추출
recent_sales = sales[
    (sales["Transaction Date"] >= start_date)
    & (sales["Transaction Date"] <= reference_date)
].copy()

print("\n===== 최근 30일 판매 데이터 =====")
print("분석 시작일:", start_date.date())
print("분석 종료일:", reference_date.date())
print("데이터 크기:", recent_sales.shape)

# 13. 매장별·상품별 판매량 집계
sales_summary = (
    recent_sales
    .groupby(["Store", "Product No"])
    .agg(
        gross_sales_30d=("gross_sales_qty", "sum"),
        return_qty_30d=("return_qty", "sum"),
        net_sales_30d=("net_sales_qty", "sum")
    )
    .reset_index()
)

# 14. 일평균 판매량 계산
sales_summary["avg_daily_sales"] = (
    sales_summary["gross_sales_30d"] / 30
)

print("\n===== 매장별·상품별 판매량 집계 =====")
print("데이터 크기:", sales_summary.shape)
print(sales_summary.head(10).to_string(index=False))

# 15. 재고 데이터와 판매 데이터 통합
merged_data = inventory.merge(
    sales_summary,
    on=["Store", "Product No"],
    how="left",
    validate="one_to_one",
    indicator=True
)

# 16. 판매 기록 매칭 여부 확인
print("\n===== 데이터 통합 결과 =====")
print("통합 데이터 크기:", merged_data.shape)

print("\n[판매 기록 매칭 결과]")
print(merged_data["_merge"].value_counts())

# 17. 판매 기록이 없는 상품의 결측치 처리
sales_columns = [
    "gross_sales_30d",
    "return_qty_30d",
    "net_sales_30d",
    "avg_daily_sales"
]

merged_data[sales_columns] = (
    merged_data[sales_columns].fillna(0)
)

# 18. 최근 거래 기록 존재 여부
merged_data["has_recent_transactions"] = (
    merged_data["_merge"] == "both"
)

# 19. 병합 확인용 컬럼 제거
merged_data = merged_data.drop(columns=["_merge"])

# 20. 최종 결과 확인
print("\n===== 통합 데이터 확인 =====")
print("데이터 크기:", merged_data.shape)

print(
    merged_data[
        [
            "Store",
            "Product No",
            "available_stock",
            "gross_sales_30d",
            "return_qty_30d",
            "net_sales_30d",
            "avg_daily_sales",
            "has_recent_transactions"
        ]
    ].head(10).to_string(index=False)
)

print("\n[남은 결측치 개수]")
print(merged_data.isnull().sum().sum())

# 21. 재고관리 정책 설정
LEAD_TIME = 7
SAFETY_DAYS = 3
TARGET_DAYS = 14

# 22. 예상 재고 소진 기간 계산
merged_data["days_of_supply"] = (
    merged_data["available_stock"].div(
        merged_data["avg_daily_sales"].replace(0, np.nan)
    )
)

# 23. 안전재고 계산
merged_data["safety_stock"] = np.ceil(
    merged_data["avg_daily_sales"] * SAFETY_DAYS
).astype(int)

# 24. 재주문점 계산
merged_data["reorder_point"] = np.ceil(
    merged_data["avg_daily_sales"] * LEAD_TIME
    + merged_data["safety_stock"]
).astype(int)

# 25. 목표재고 계산
merged_data["target_stock"] = np.ceil(
    merged_data["avg_daily_sales"] * TARGET_DAYS
    + merged_data["safety_stock"]
).astype(int)

# 26. 재고관리 지표 확인
print("\n===== 재고관리 지표 계산 결과 =====")

result_columns = [
    "Store",
    "Product No",
    "available_stock",
    "gross_sales_30d",
    "avg_daily_sales",
    "days_of_supply",
    "safety_stock",
    "reorder_point",
    "target_stock"
]

print(
    merged_data.loc[
        merged_data["avg_daily_sales"] > 0,
        result_columns
    ].head(10).to_string(index=False)
)

print("\n[최근 판매량이 있는 재고 기록 수]")
print((merged_data["avg_daily_sales"] > 0).sum())

print("\n[최근 판매량이 없는 재고 기록 수]")
print((merged_data["avg_daily_sales"] == 0).sum())

# 27. 자동화에 필요한 컬럼 선택
output_columns = [
    "Store",
    "Product No",
    "Product Description",
    "Product Category",
    "Supplier",
    "Qty on hand",
    "available_stock",
    "stock_anomaly",
    "gross_sales_30d",
    "return_qty_30d",
    "net_sales_30d",
    "avg_daily_sales",
    "has_recent_transactions",
    "days_of_supply",
    "safety_stock",
    "reorder_point",
    "target_stock"
]

processed_data = merged_data[output_columns].copy()

# 28. 컬럼명 변경
processed_data = processed_data.rename(columns={
    "Store": "store_id",
    "Product No": "product_id",
    "Product Description": "product_name",
    "Product Category": "category",
    "Supplier": "supplier",
    "Qty on hand": "current_stock"
})

# 29. 분석 기준일 추가
processed_data["reference_date"] = REFERENCE_DATE

# 30. 전처리 데이터 저장 폴더 생성
OUTPUT_DIR = DATA_DIR / "processed"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

# 31. CSV 파일 저장
output_path = OUTPUT_DIR / "inventory_processed.csv"

processed_data.to_csv(
    output_path,
    index=False,
    encoding="utf-8-sig"
)

# 32. 저장 결과 확인
print("\n===== 최종 전처리 완료 =====")
print("저장 경로:", output_path)
print("최종 데이터 크기:", processed_data.shape)
print("컬럼 목록:", processed_data.columns.tolist())

print("\n[최종 데이터 미리보기]")
print(processed_data.head().to_string(index=False))