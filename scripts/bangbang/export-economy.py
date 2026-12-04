"""Run: python -I scripts/bangbang/export-economy.py. Native source DB is read-only."""
import json
from pathlib import Path
import sqlite3
root=Path(__file__).resolve().parents[2]
server=root/'BangBang/BangBang_Offline-main/BangBang_Offline-main/server'
db=server.parent/'data/bangbang.sqlite3'
with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as c:
 c.row_factory=sqlite3.Row
 def rows(table):return [dict(r) for r in c.execute('SELECT * FROM "'+table+'"')]
 items={r['nItemId']:r for r in rows('client_ItemTemplate_table')}
 helpers={r['nId']:r for r in rows('client_BoosterTemplate_table')}
 levels={r['nLevel']:r['iExp'] for r in rows('client_BoosterLevelTemplate_table')}
 data={'items':items,'helpers':helpers,'levels':levels,'costs':rows('client_ConsumeLevelTemplate_table'),'shop':json.loads((server/'normal_shop_catalog.json').read_text())}
out=root/'games/bangbang/html5/static-server/economy-catalog.json'
out.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
print(out.relative_to(root),out.stat().st_size)
