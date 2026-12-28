serve:
	DIGESTION_D=/home/jcreed/proj/workbench/digestion/web/fake-d npm --prefix frontend run dev

data:
	npm run fake -- --src ~/agent-reference/mathlib/ --include Mathlib/Order Mathlib/Algebra/Group Mathlib/Logic --out web/fake-d
