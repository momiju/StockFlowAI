import pandas as pd
from pathlib import Path

# 프로젝트 경로 설정
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"

# CSV 데이터 불러오기
inventory = pd.read_csv(
    DATA_DIR / "retail_inventory_ml_apl.csv",
    low_memory=False
)

sales = pd.read_csv(
    DATA_DIR / "retail_sales_ml_apl.csv",
    low_memory=False
)

# 재고 데이터 확인
print("\n===== 재고 데이터 (Inventory) =====")
print("데이터 크기:", inventory.shape)

print("\n[컬럼 목록]")
print(inventory.columns.tolist())

print("\n[상위 5개 데이터]")
print(inventory.head().to_string())

print("\n[데이터 타입]")
print(inventory.dtypes)

print("\n[결측치 개수]")
print(inventory.isnull().sum())

# 판매 데이터 확인
print("\n===== 판매 데이터 (Sales) =====")
print("데이터 크기:", sales.shape)

print("\n[컬럼 목록]")
print(sales.columns.tolist())

print("\n[상위 5개 데이터]")
print(sales.head().to_string())

print("\n[데이터 타입]")
print(sales.dtypes)

print("\n[결측치 개수]")
print(sales.isnull().sum())


# 결측률 확인
print("\n===== 결측률 (%) =====")

print("\n[Inventory]")
print(inventory.isnull().mean() * 100)

print("\n[Sales]")
print(sales.isnull().mean() * 100)

# 중복 데이터 확인
print("\n===== 중복 데이터 =====")

print("재고 데이터 중복 행:", inventory.duplicated().sum())
print("판매 데이터 중복 행:", sales.duplicated().sum())

# 이상치 확인
print("\n===== 이상치 확인 =====")

print("\n[재고 수량 기초 통계]")
print(inventory["Qty on hand"].describe())

print("\n[판매 수량 기초 통계]")
print(sales["Qty Sold"].describe())

print("\n[음수 및 0 수량 확인]")
print("음수 재고:", (inventory["Qty on hand"] < 0).sum())
print("재고 0개:", (inventory["Qty on hand"] == 0).sum())
print("음수 판매량:", (sales["Qty Sold"] < 0).sum())
print("판매량 0개:", (sales["Qty Sold"] == 0).sum())

# 반품 데이터 확인
print("\n===== 반품 데이터 확인 =====")

print("\n[반품 여부별 데이터 개수]")
print(sales["Is Return"].value_counts())

print("\n[반품 여부별 판매 수량 통계]")
print(sales.groupby("Is Return")["Qty Sold"].describe())

# 날짜 데이터 확인
print("\n===== 날짜 데이터 확인 =====")

print("\n[재고 데이터 기간]")
print("시작일 최솟값:", inventory["Start Date"].min())
print("시작일 최댓값:", inventory["Start Date"].max())
print("종료일 최솟값:", inventory["End Date"].min())
print("종료일 최댓값:", inventory["End Date"].max())

print("\n[종료일 9999-12-31 데이터 개수]")
print((inventory["End Date"] == "9999-12-31").sum())

print("\n[판매 데이터 기간]")
print("최초 판매일:", sales["Transaction Date"].min())
print("마지막 판매일:", sales["Transaction Date"].max())

# 매장 및 상품 정보 확인
print("\n===== 매장 및 상품 정보 =====")

print("재고 데이터 매장 수:", inventory["Store"].nunique())
print("판매 데이터 매장 수:", sales["Store"].nunique())

print("재고 데이터 상품 수:", inventory["Product No"].nunique())
print("판매 데이터 상품 수:", sales["Product No"].nunique())

# 분석 기준일의 재고 데이터 추출
reference_date = "2026-04-24"

current_inventory = inventory[
    (inventory["Start Date"] <= reference_date)
    & (inventory["End Date"] >= reference_date)
].copy()

print("\n===== 기준일 재고 데이터 =====")

print("기준일:", reference_date)
print("재고 데이터 크기:", current_inventory.shape)

print("매장 수:", current_inventory["Store"].nunique())
print("상품 수:", current_inventory["Product No"].nunique())

print("\n[매장 + 상품코드 중복 확인]")
print(
    current_inventory.duplicated(
        subset=["Store", "Product No"]
    ).sum()
)

print("\n[음수 재고 및 0개 재고]")
print("음수 재고:", (current_inventory["Qty on hand"] < 0).sum())
print("재고 0개:", (current_inventory["Qty on hand"] == 0).sum())

print("\n[매장별 재고 기록 수 TOP 10]")
print(current_inventory["Store"].value_counts().head(10))
