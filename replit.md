# İETT Sefer Saatleri API ve Rota Planlayıcı

İETT (İstanbul otobüs ve metrobüs) duraklarının ve hatlarının planlanan sefer saatlerini JSON olarak veren REST API ve onu kullanan harita tabanlı rota planlayıcı web uygulaması (`artifacts/iett-rota`). Canlı araç konumu yoktur.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — API sunucusunu çalıştırır (uygulama yolu `/api`)
- `pnpm run typecheck` — tüm paketlerde tip kontrolü
- `pnpm --filter @workspace/api-spec run codegen` — OpenAPI şemasından Zod şemalarını üretir
- `pnpm --filter @workspace/scripts run build-gtfs [-- ./gtfs.zip]` — GTFS zip'ini `artifacts/api-server/data/iett-gtfs.json.gz` dosyasına dönüştürür (zip verilmezse varsayılan GitHub kopyasından indirir; `unzip` gerekir)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5, pino
- Doğrulama: Zod (`lib/api-zod`, OpenAPI'den Orval ile üretilir)
- Derleme: esbuild (ESM paket)
- Veritabanı yok: veri başlangıçta belleğe yüklenir

## Where things live

- `lib/api-spec/openapi.yaml` — API sözleşmesinin tek kaynağı (uç noktalar ve şemalar)
- `artifacts/api-server/src/routes/` — `meta`, `stops`, `lines`, `plan` rotaları
- `artifacts/iett-rota/` — React + Vite + Leaflet rota planlayıcı (tek sayfa `/`; durak seç, haritada güzergâhı ve sıradaki seferleri gör)
- `artifacts/api-server/src/lib/gtfs/` — veri yükleme (`dataset.ts`), sorgular (`queries.ts`), aktarmasız rota planı (`plan.ts`), saat dilimi (`time.ts`), arama/mesafe (`text.ts`)
- `artifacts/api-server/data/iett-gtfs.json.gz` — işlenmiş GTFS verisi (repoda tutulur)
- `scripts/src/build-iett-gtfs.ts` — veri dosyasını üreten betik

## Architecture decisions

- Resmi İBB portalı (data.ibb.gov.tr) Türkiye dışından açılmadığı için çalışma anında İBB'ye bağlanılmaz. Veri, resmi dosyaların GitHub'daki bir kopyasından (2026-08-22) önceden işlenip repoya konur.
- Resmi GTFS'te her seferin yalnızca ilk ve son durağında saat var. Ara durak saatleri duraklar arası mesafeye göre hesaplanır ve yanıtta `estimated: true` olur.
- Durak anahtarı İETT `stop_code`'dur. Kodu olmayan garaj/park durakları durak uç noktalarında yer almaz.
- İstanbul sabit UTC+03:00 kabul edilir. Saat dilimi verilmeyen `at` değerleri +03:00 sayılır.
- Hattın son durağı o hat için kalkış sayılmaz (yolcu almaz).
- `GET /api/plan` yalnızca aktarmasız (direkt) hatları bulur. Başlangıç ve varış seçilen duraklardır; biniş/iniş durağı, hat güzergâhında bu duraklara en yakın (varsayılan 500 m içindeki) duraktır.
- Harita altlığı OpenStreetMap standart karoları (anahtar gerekmez). CARTO `rastertiles/voyager` artık "API KEY REQUIRED" filigranı döndürdüğü için kullanılmaz.

## Gotchas

- `routes.txt` içindeki `route_long_name` çift kodlanmış (mojibake); `build-gtfs` bunu onarır. Bazı baytlar cp1252 yerine C1 kontrol karakteri olarak kaydedilmiş, onarım bunu da ele alır.
- Veri 31.12.2026'ya kadar geçerli; resmi tatil takvimi yok (bayramlarda gerçek saatler farklı olabilir).
- Metro, tramvay, Marmaray ve vapur verisi yok.
- `lib/api-zod/src/index.ts` içindeki açık yeniden dışa aktarım, Orval'ın hem path hem query parametresi olan uç noktalarda ürettiği çakışan `<Op>Params` adlarını çözer; kaldırmayın.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
