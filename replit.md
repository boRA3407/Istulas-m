# İETT Sefer Saatleri API ve Rota Planlayıcı

İstanbul toplu taşıma (İETT otobüs ve metrobüs, Metro İstanbul metro/tramvay/füniküler/teleferik, Şehir Hatları vapurları) duraklarının ve hatlarının planlanan sefer saatlerini JSON olarak veren REST API ve onu kullanan harita tabanlı rota planlayıcı web uygulaması (`artifacts/iett-rota`). Canlı araç konumu yoktur.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — API sunucusunu çalıştırır (uygulama yolu `/api`)
- `pnpm run typecheck` — tüm paketlerde tip kontrolü
- `pnpm --filter @workspace/api-spec run codegen` — OpenAPI şemasından Zod şemalarını üretir
- `pnpm --filter @workspace/scripts run build-gtfs [-- ./gtfs.zip]` — GTFS zip'ini `artifacts/api-server/data/iett-gtfs.json.gz` dosyasına dönüştürür (zip verilmezse varsayılan GitHub kopyasından indirir; `unzip` gerekir)
- `pnpm --filter @workspace/scripts run build-metro` — Metro İstanbul mobil API'sinden `metro.json.gz` üretir (ağ gerekir)
- `pnpm --filter @workspace/scripts run build-ferry` — `scripts/data/sehir-hatlari-2026-kis/*.md` dosyalarından `ferry.json.gz` üretir (ağ gerekmez)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5, pino
- Doğrulama: Zod (`lib/api-zod`, OpenAPI'den Orval ile üretilir)
- Derleme: esbuild (ESM paket)
- Veritabanı yok: veri başlangıçta belleğe yüklenir

## Where things live

- `lib/api-spec/openapi.yaml` — API sözleşmesinin tek kaynağı (uç noktalar ve şemalar)
- `artifacts/api-server/src/routes/` — `meta`, `stops`, `lines`, `plan`, `places`, `journey` rotaları
- `artifacts/iett-rota/` — React + Vite + Leaflet rota planlayıcı (tek sayfa `/`; yer/durak ara, aktarmalı rotaları haritada gör)
- `artifacts/api-server/src/lib/gtfs/` — veri yükleme (`dataset.ts`), sorgular (`queries.ts`), aktarmasız/aktarmalı planlayıcılar (`plan.ts`, `journey.ts`), yer araması (`places.ts`), saat dilimi (`time.ts`), arama/mesafe (`text.ts`)
- `artifacts/api-server/data/` — işlenmiş çizelge dosyaları, repoda tutulur: `iett-gtfs.json.gz` (otobüs, metrobüs, T2), `metro.json.gz`, `ferry.json.gz`; açılışta hepsi birleştirilir, biri eksikse sunucu açılmaz
- `scripts/src/build-*.ts` — veri dosyalarını üreten betikler (`build-iett-gtfs`, `build-metro`, `build-ferry`); ortak ham tipler `scripts/src/lib/raw-dataset.ts`
- `artifacts/iett-rota/src/lib/mode.ts` — ulaşım türü etiket/ikon/renk eşlemesi

## Architecture decisions

- Resmi İBB portalı (data.ibb.gov.tr) Türkiye dışından açılmadığı için çalışma anında İBB'ye bağlanılmaz. Veri, resmi dosyaların GitHub'daki bir kopyasından (2026-08-22) önceden işlenip repoya konur.
- Resmi GTFS'te her seferin yalnızca ilk ve son durağında saat var. Ara durak saatleri duraklar arası mesafeye göre hesaplanır ve yanıtta `estimated: true` olur.
- Durak anahtarı durak kodudur: İETT `stop_code`, metro istasyonları `MET-<id>`, vapur iskeleleri `VAP-<ad>`. Kodu olmayan garaj/park durakları durak uç noktalarında yer almaz.
- Ulaşım türü (`mode`) hat başına belirlenir: metro ve vapur dosyaları kendi türünü taşır; İETT dosyasında türü yoktur, `dataset.ts` metrobüs hatlarını (34 ailesi) ve `T2` tramvayını ad listesiyle ayırır, kalanı otobüs sayılır. Durağın türü uğrayan hatlar tek türdeyse o tür, karışıksa otobüstür.
- Kaynaklar arası hat kodu çakışması açılışta hata verir. İETT'nin `M5` otobüs hattı Metro İstanbul M5 ile çakıştığı için `M5-OTOBUS` olarak yeniden adlandırılır.
- Vapur seferleri Şehir Hatları kış tarifesinin (7 Eylül 2026 – 27 Haziran 2027) yalnızca açıkça yayımlanmış kısmıdır; yalnızca kalkış saati yayımlanan hatlarda varış saati mesafeden hesaplanır (`estimated`). Kadıköy/Üsküdar–Karaköy–Eminönü hatlarında çizelge yalnızca Anadolu yakasından Eminönü yönünü veriyor. İskele koordinatları yaklaşıktır.
- Marmaray, İDO, Turyol ve Dentur kapsam dışıdır (güncel, erişilebilir veri yok).
- İstanbul sabit UTC+03:00 kabul edilir. Saat dilimi verilmeyen `at` değerleri +03:00 sayılır.
- Hattın son durağı o hat için kalkış sayılmaz (yolcu almaz).
- `GET /api/plan` yalnızca aktarmasız (direkt) hatları bulur. Başlangıç ve varış seçilen duraklardır; biniş/iniş durağı, hat güzergâhında bu duraklara en yakın (varsayılan 500 m içindeki) duraktır.
- `GET /api/places` yer ve durak arar; duraklar yazarken aranır, İstanbul içi adres/yer sorgusu yalnızca açıkça `includePlaces=true` ile başlatılır. Nominatim herkese açık hizmeti otomatik tamamlama için kullanılmaz; istekler sunucuda saniyede en fazla bir kez sıraya alınır, 6 saat bellekte tutulur ve `User-Agent` gönderilir. Adres sorguları OpenStreetMap Nominatim'e iletilir.
- `GET /api/journey` başlangıç/varış koordinatlarından, yürüme erişimini ve en fazla üç aktarmayı hesaba katarak en erken varış rotalarını arar. Erişim/çıkış yarıçapı 600 m (durak bulunmazsa 1,2 km), aktarma yürümesi 250 m, asgari aktarma süresi 2 dk, arama ufku 8 saattir. Şebeke içindeki eş/ters saatler sıfır süreli yolculuk üretmesin diye hesaplanan süreyle tahmin edilir ve yanıtta `estimated: true` işaretlenir.
- Harita altlığı OpenStreetMap standart karoları (anahtar gerekmez). CARTO `rastertiles/voyager` artık "API KEY REQUIRED" filigranı döndürdüğü için kullanılmaz.

## Gotchas

- `routes.txt` içindeki `route_long_name` çift kodlanmış (mojibake); `build-gtfs` bunu onarır. Bazı baytlar cp1252 yerine C1 kontrol karakteri olarak kaydedilmiş, onarım bunu da ele alır.
- Veri 31.12.2026'ya kadar geçerli; resmi tatil takvimi yok (bayramlarda gerçek saatler farklı olabilir).
- Metro verisi hafta içi, cumartesi ve pazar için ayrı alınmış üç gün tipi anlık görüntüsüdür; vapur çizelgesi kış tarifesidir, yaz tarifesi başlayınca yeniden üretilmeli.
- `lib/api-zod/src/index.ts` içindeki açık yeniden dışa aktarım, Orval'ın hem path hem query parametresi olan uç noktalarda ürettiği çakışan `<Op>Params` adlarını çözer; kaldırmayın.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
