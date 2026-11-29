import { useEffect, type ReactNode } from 'react';
import { Link } from 'wouter';

const SUPPORT_EMAIL = 'boramuhammedbora3444@gmail.com';
const UPDATED = '26 Kasım 2026 / November 26, 2026';

function usePageMeta(title: string, description: string) {
  useEffect(() => {
    const previousTitle = document.title;
    const descriptionTag = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const previousDescription = descriptionTag?.content;

    document.title = title;
    descriptionTag?.setAttribute('content', description);

    return () => {
      document.title = previousTitle;
      if (descriptionTag && previousDescription !== undefined) {
        descriptionTag.setAttribute('content', previousDescription);
      }
    };
  }, [title, description]);
}

function PublicPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  usePageMeta(title, description);

  return (
    <main data-testid="page-public-info" className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6 sm:py-12">
      <div className="mx-auto max-w-3xl">
        <Link
          href="/"
          data-testid="link-home"
          className="text-sm font-bold tracking-wide text-accent hover:underline"
        >
          İstanbul Ulaşım
        </Link>
        <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Son güncelleme / Last updated: {UPDATED}</p>
        <div className="mt-7 space-y-5">{children}</div>
        <nav aria-label="Sayfa bağlantıları / Page links" className="mt-7 flex gap-5 border-t border-border pt-5 text-sm">
          <Link href="/privacy" data-testid="link-privacy" className="text-primary underline-offset-4 hover:underline">
            Gizlilik / Privacy
          </Link>
          <Link href="/support" data-testid="link-support" className="text-primary underline-offset-4 hover:underline">
            Destek / Support
          </Link>
        </nav>
      </div>
    </main>
  );
}

function InfoSection({ language, title, children }: { language: string; title: string; children: ReactNode }) {
  return (
    <section
      lang={language}
      aria-labelledby={`section-${language}`}
      data-testid={`section-${language}`}
      className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-8"
    >
      <h2 id={`section-${language}`} className="text-xl font-bold">{title}</h2>
      <div className="mt-4 space-y-4 text-sm leading-7 text-card-foreground">{children}</div>
    </section>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return <h3 className="pt-2 text-base font-bold text-foreground">{children}</h3>;
}

export function PrivacyPolicyPage() {
  return (
    <PublicPage
      title="Gizlilik Politikası / Privacy Policy"
      description="İstanbul Ulaşım uygulamasında konum, rota aramaları, reklamlar ve harita hizmetlerinin nasıl kullanıldığını öğrenin."
    >
      <InfoSection language="tr" title="Türkçe">
        <p>İstanbul Ulaşım, İstanbul toplu taşıma güzergâhlarını bulmaya yardımcı olur. Hesap açmanız gerekmez. Uygulamada Google AdMob üzerinden uygulama açılış reklamları gösterilebilir.</p>
        <SectionHeading>İşlenen bilgiler</SectionHeading>
        <ul className="list-disc space-y-2 pl-5">
          <li><strong>Konum:</strong> Cihaz konum iznini verdiğinizde mevcut konumunuz başlangıç noktası olarak kullanılır. Başlangıç ve varış koordinatları güzergâh hesaplamak için İstanbul Ulaşım API’sine gönderilir. Konum izni isteğe bağlıdır; durak veya adresi elle seçebilirsiniz.</li>
          <li><strong>Yer araması:</strong> Harita üzerinde adres veya yer aradığınızda arama metni, sonuç bulmak için OpenStreetMap Nominatim hizmetine gönderilebilir. İETT durak aramaları uygulamanın toplu taşıma verisiyle yapılır.</li>
          <li><strong>Harita ve hat çizgileri:</strong> iOS uygulamasında Apple Harita altyapısı, web ve Android’de OpenStreetMap karoları kullanılır. Normal otobüs çizgileri için yalnızca toplu taşıma verisindeki herkese açık durak koordinatları OpenStreetMap yönlendirme hizmetine gönderilir. Metrobüs çizgileri durak noktaları arasında doğrudan çizilir; yönlendirme hizmetine gönderilmez.</li>
          <li><strong>Canlı İETT araçları:</strong> Seçili rotadaki otobüslerin konumlarını almak için hat kodları İstanbul Ulaşım API’sine gönderilir. API canlı kaynağa erişemezse cihaz resmi İETT servisine doğrudan bağlanabilir; cihazın GPS konumu bu isteğe eklenmez. İstek sağlayıcılarının IP ve bağlantı kayıtları kendi gizlilik kurallarına tabidir.</li>
          <li><strong>Teknik günlükler:</strong> API; istek yöntemi, sorgu parametreleri çıkarılmış URL yolu, yanıt kodu ve istek kimliği gibi çalışma bilgilerini kaydedebilir. Başlangıç/varış koordinatları URL günlüklerine eklenmez.</li>
        </ul>
        <SectionHeading>Saklama ve paylaşım</SectionHeading>
        <p>Uygulama, arama geçmişini veya konum geçmişini kendi veritabanında saklamaz. API, yer araması sonuçlarını ve herkese açık toplu taşıma duraklarından üretilen yol geometrilerini geçici olarak bellekte önbelleğe alabilir; bunlar kişisel yolculuk geçmişi değildir.</p>
        <p>Rota hesaplama Replit üzerinde çalışan API tarafından yapılır. Yer aramaları ve yol çizgileri için OpenStreetMap; iOS uygulamasındaki temel harita için Apple Harita hizmetleri kullanılabilir. Bu sağlayıcılara ulaşan IP adresi ve istek bilgileri, kendi gizlilik kurallarına tabidir.</p>
        <SectionHeading>Reklamlar ve izinler</SectionHeading>
        <p>Google AdMob reklamları sunmak, ölçmek ve geçersiz etkinliği önlemek için IP adresi, cihaz ve uygulama bilgileri, reklam etkileşimleri ve tanılama verilerini işleyebilir. Gerekli bölgelerde Google Kullanıcı Mesajlaşma Platformu (UMP) izin tercihlerini alır; reklam isteği yalnızca SDK reklam isteğine izin verdiğinde yapılır. Uygulama açılış reklamını kapatabilirsiniz. Gerekli olduğunda reklam gizlilik tercihleri uygulama ayarlarında gösterilir.</p>
        <SectionHeading>Tercihleriniz ve iletişim</SectionHeading>
        <p>Konum iznini cihaz ayarlarından istediğiniz zaman kapatabilir ve başlangıç/varış noktalarını elle seçebilirsiniz. Reklam izin tercihlerinizi uygulama ayarlarındaki gizlilik seçeneğinden yönetebilirsiniz. E-posta ile iletişime geçerseniz adresiniz ve mesaj içeriğiniz yalnızca yanıt vermek için işlenir; e-posta sağlayıcınızın kendi kuralları da geçerlidir. Gizlilik veya destek talepleri için <a className="break-all text-primary underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> adresine yazabilirsiniz.</p>
      </InfoSection>

      <InfoSection language="en-US" title="English (U.S.)">
        <p>İstanbul Ulaşım helps find public-transit routes in Istanbul. No account is required. The app may show app open ads through Google AdMob.</p>
        <SectionHeading>Information processed</SectionHeading>
        <ul className="list-disc space-y-2 pl-5">
          <li><strong>Location:</strong> If you grant device location permission, your current location can be used as the starting point. Start and destination coordinates are sent to the İstanbul Ulaşım API to calculate a route. Location permission is optional; you can choose a stop or address manually.</li>
          <li><strong>Place searches:</strong> When you search for an address or place on the map, the search text may be sent to OpenStreetMap Nominatim to find results. IETT stop searches use the app’s transit dataset.</li>
          <li><strong>Maps and route lines:</strong> The iOS app uses Apple Maps; the web and Android apps use OpenStreetMap tiles. For regular bus lines, only publicly available transit-stop coordinates are sent to the OpenStreetMap routing service. Metrobus lines are drawn directly between stops and are not sent to that routing service.</li>
          <li><strong>Live IETT vehicles:</strong> Line codes for buses on the selected route are sent to the İstanbul Ulaşım API to retrieve vehicle positions. If the API cannot reach the live source, the device may connect directly to the official IETT service; the device’s GPS location is not included in that request. Provider IP and connection logs are subject to their own privacy policies.</li>
          <li><strong>Technical logs:</strong> The API may log operational details such as request method, URL path with query parameters removed, response code, and request ID. Start and destination coordinates are not included in URL logs.</li>
        </ul>
        <SectionHeading>Storage and sharing</SectionHeading>
        <p>The app does not store route-search history or location history in its own database. The API may temporarily cache place-search results and road geometry calculated from public transit stops in memory; these are not personal trip histories.</p>
        <p>Route requests are processed by the API hosted on Replit. OpenStreetMap may be used for place search and route lines; the iOS app uses Apple Maps for its base map. IP addresses and request information received by these providers are subject to their own privacy policies.</p>
        <SectionHeading>Advertising and consent</SectionHeading>
        <p>Google AdMob may process IP address, device and app information, ad interactions, and diagnostics to deliver and measure ads and prevent invalid activity. In regions where consent is required, Google’s User Messaging Platform (UMP) collects consent choices; ad requests are made only when the SDK allows them. You can close an app open ad. When required, advertising privacy options are available in the app settings.</p>
        <SectionHeading>Your choices and contact</SectionHeading>
        <p>You can turn off location permission in your device settings at any time and enter start and destination points manually. You can manage advertising consent in the app settings when the option is required. If you email us, your address and message are processed only to respond; your email provider’s own policies also apply. For privacy or support requests, email <a className="break-all text-primary underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      </InfoSection>
    </PublicPage>
  );
}

export function SupportPage() {
  return (
    <PublicPage
      title="Destek / Support"
      description="İstanbul Ulaşım uygulaması için Türkçe veya İngilizce destek alın."
    >
      <InfoSection language="tr" title="Türkçe Destek">
        <p>İstanbul Ulaşım ile ilgili soru, sorun veya düzeltme önerilerinizi e-posta ile iletebilirsiniz.</p>
        <a
          data-testid="link-support-email-tr"
          className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90"
          href={`mailto:${SUPPORT_EMAIL}?subject=%C4%B0stanbul%20Ula%C5%9F%C4%B1m%20Destek`}
        >
          Destek ekibine e-posta gönder
        </a>
        <SectionHeading>Yardım alırken</SectionHeading>
        <ul className="list-disc space-y-2 pl-5">
          <li>Cihaz modelinizi ve iOS/Android sürümünüzü belirtin.</li>
          <li>Rota veya sefer sorunlarında hat adını, durak adlarını ve yaklaşık deneme saatini yazın.</li>
          <li>Gerekmedikçe ev adresi veya kesin konum gibi hassas bilgileri e-postayla göndermeyin.</li>
        </ul>
        <p>Konum izni çalışmıyorsa cihaz ayarlarından İstanbul Ulaşım için konum iznini kontrol edin. Uygulamadaki sefer saatleri planlı toplu taşıma verisine dayanır.</p>
        <p>Gizlilik uygulamalarımızı <Link href="/privacy" className="text-primary underline">Gizlilik Politikası</Link> sayfasında okuyabilirsiniz.</p>
      </InfoSection>

      <InfoSection language="en-US" title="English (U.S.) Support">
        <p>For questions, problems, or corrections about İstanbul Ulaşım, contact us by email.</p>
        <a
          data-testid="link-support-email-en"
          className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90"
          href={`mailto:${SUPPORT_EMAIL}?subject=Istanbul%20Ulasim%20Support`}
        >
          Email support
        </a>
        <SectionHeading>When requesting help</SectionHeading>
        <ul className="list-disc space-y-2 pl-5">
          <li>Include your device model and iOS/Android version.</li>
          <li>For a route or timetable issue, include the line, stop names, and approximate time you tried it.</li>
          <li>Please do not email sensitive information such as your home address or exact location unless necessary.</li>
        </ul>
        <p>If location permission is not working, check the İstanbul Ulaşım permission in your device settings. Timetable information in the app is based on scheduled transit data.</p>
        <p>Read our <Link href="/privacy" className="text-primary underline">Privacy Policy</Link> for information about data handling.</p>
      </InfoSection>
    </PublicPage>
  );
}
