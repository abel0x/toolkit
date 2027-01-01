/*
   Toolkit: Turkish interface copy
   The shared Turkish dictionary and the pattern rules for dynamic
   strings. With i18n-expansion.js it is the source of every Turkish
   string: build.py translates the /tr/ pages with both and cuts them
   into small per-page packs (assets/js/i18n/tr/); only 404.html loads
   them whole. English pages never download Turkish copy.
   English source text is deliberately the key, so static pages and
   generated controls share one dictionary without a framework.
 */

(function registerTurkish() {
  'use strict';

  const strings = Object.freeze({
    // Navigation, footer and shared interface
    'Language': 'Dil',
    'Toolkit home': 'Toolkit ana sayfası',
    'View project license': 'Proje lisansını görüntüle',
    'Theme: Graphite': 'Tema: Grafit',
    'Theme: Midnight': 'Tema: Gece mavisi',
    'License | Toolkit': 'Lisans | Toolkit',
    '404: Page Not Found · Toolkit': '404: Sayfa Bulunamadı · Toolkit',
    'Main navigation': 'Ana gezinme',
    'Open navigation menu': 'Gezinme menüsünü aç',
    'Close navigation menu': 'Gezinme menüsünü kapat',
    'Tools': 'Araçlar',
    'Browse All Tools': 'Tüm Araçlara Göz At',
    'Browse All 78 Tools': '78 Aracın Tümüne Göz At',
    'Home': 'Ana sayfa',
    'Back to home': 'Ana sayfaya dön',
    'Go Home': 'Ana Sayfa',
    'Privacy-first developer utilities. Everything runs in your browser.': 'Gizlilik odaklı geliştirici araçları. Her şey tarayıcınızda çalışır.',
    'No data leaves your device.': 'Verileriniz cihazınızdan ayrılmaz.',
    'Buy me a coffee': 'Bana kahve ısmarla',
    'GitHub profile of abel0x': 'abel0x GitHub profili',
    'Breadcrumb': 'Gezinti yolu',
    'Related tools': 'İlgili araçlar',
    'Related': 'İlgili',
    'All security tools': 'Tüm güvenlik araçları',
    'All encoding tools': 'Tüm kodlama araçları',
    'All dev tools': 'Tüm geliştirici araçları',
    'All data tools': 'Tüm veri araçları',
    'All CSS and color tools': 'Tüm CSS ve renk araçları',
    'All text tools': 'Tüm metin araçları',
    'All generators': 'Tüm oluşturucular',
    'All converters': 'Tüm dönüştürücüler',
    'All web utilities': 'Tüm web araçları',
    'All media tools': 'Tüm medya araçları',
    'License': 'Lisans',
    'Project license': 'Proje lisansı',
    'Toolkit is made available under the Apache License 2.0.': 'Toolkit, Apache License 2.0 kapsamında sunulmaktadır.',
    'Apache License 2.0': 'Apache Lisansı 2.0',
    'Copyright 2024-2027 abel0x.': 'Telif hakkı 2024-2027 abel0x.',
    'Download LICENSE': 'LICENSE dosyasını indir',
    "This page is a readable copy of the project's canonical LICENSE file.": 'Bu sayfa, projenin asıl LICENSE dosyasının okunabilir kopyasıdır.',
    'Third-party notices': 'Üçüncü taraf bildirimleri',
    'Some word-list data carries its own source and licence terms. Those terms remain in effect.': 'Bazı kelime listesi verilerinin kendi kaynak ve lisans koşulları vardır. Bu koşullar geçerliliğini korur.',
    'Full license text': 'Lisansın tam metni',
    'All 78 Tools': '78 Aracın Tümü',
    'Explore Tools': 'Araçları Keşfet',
    'Featured Tools': 'Öne Çıkan Araçlar',
    'All Tools': 'Tüm Araçlar',
    'All': 'Tümü',
    'Text': 'Metin',
    'Web': 'Web',
    'Open tool': 'Aracı aç',
    'Filter tools': 'Araçları filtrele',
    'Filter tools by category': 'Araçları kategoriye göre filtrele',
    'Search tools': 'Araç ara',
    'Search 78 tools…': '78 araç ara…',
    'Developer Utilities Suite': 'Geliştirici Araçları Paketi',
    'Everyday developer utilities, without the backend.': 'Günlük geliştirici araçları, sunucu olmadan.',
    'The Ultimate': 'En Kapsamlı',
    'A curated set of cryptographic & encoding utilities, built for precision. No tracking. No backend. Pure client-side.': 'Hassas kullanım için özenle seçilmiş kriptografi ve kodlama araçları. Takip yok. Sunucu yok. Tamamen tarayıcıda çalışır.',
    'Servers': 'Sunucu',
    'Private': 'Özel',
    'Click any card to open the tool on its own dedicated page. Press / to search.': 'Aracı kendi sayfasında açmak için herhangi bir karta tıklayın. Aramak için / tuşuna basın.',
    'Find tools': 'Araç bul',
    'Find a tool': 'Araç bul',
    'Keyboard shortcuts': 'Klavye kısayolları',
    "Every tool runs in your browser. Nothing you type, open or generate is sent anywhere.": "Her araç tarayıcınızda çalışır. Yazdığınız, açtığınız ya da ürettiğiniz hiçbir şey bir yere gönderilmez.",
    "In short": "Kısaca",
    "No accounts, no cookies, no analytics, no ads and no tracking.": "Hesap yok, çerez yok, analitik yok, reklam yok, izleme yok.",
    "Your input is processed on your device with the browser's own features (Web Crypto, FileReader, Canvas, Web Audio). It is never uploaded.": "Girdiniz cihazınızda, tarayıcının kendi özellikleriyle (Web Crypto, FileReader, Canvas, Web Audio) işlenir. Hiçbir zaman yüklenmez.",
    "Toolkit keeps a few small preferences in your browser, listed below, and nothing else.": "Toolkit tarayıcınızda aşağıda listelenen birkaç küçük tercihi saklar, başka hiçbir şeyi değil.",
    "Kept in your browser": "Tarayıcınızda saklananlar",
    "These stay on this device, in this browser's storage for the site. Clearing the site's data removes them.": "Bunlar bu cihazda, bu tarayıcının siteye ayırdığı depolamada kalır. Sitenin verilerini temizlemek hepsini siler.",
    "Your language choice, so English and Turkish pages open in the language you picked.": "Dil seçiminiz; böylece sayfalar seçtiğiniz dilde açılır.",
    "Your colour theme, only if you switch to Midnight with the theme button in the header. Switching back to Graphite deletes it.": "Renk temanız; yalnızca üst kısımdaki tema düğmesiyle Gece mavisi'ne geçerseniz. Grafit'e dönmek bu kaydı siler.",
    "The last eight tools you opened, shown in the “Recently used” tab on the home page and first in the tool finder (Ctrl/Cmd + K). “Clear” on the home page or “Clear recent” in the finder deletes the list.": "Son açtığınız sekiz araç; ana sayfadaki “Son kullanılanlar” sekmesinde ve araç bulucuda (Ctrl/Cmd + K) en üstte gösterilir. Ana sayfadaki “Temizle” ya da bulucudaki “Son kullanılanları temizle” listeyi siler.",
    "The Typing Speed Test's options, such as mode and word list.": "Yazma Hızı Testi'nin mod ve kelime listesi gibi ayarları.",
    "Your best Typing Speed Test scores, only if you turn on “Remember personal bests”. The test can delete them.": "Yazma Hızı Testi'ndeki en iyi sonuçlarınız; yalnızca “Kişisel rekorları hatırla”yı açarsanız. Test bunları silebilir.",
    "A note for this tab only (session storage) that stops a language redirect from repeating.": "Yalnızca bu sekmeye ait bir not (oturum depolaması); dil yönlendirmesinin tekrarlanmasını önler.",
    "Offline copy": "Çevrimdışı kopya",
    "The service worker stores the site's own files so the tools work without a connection. It holds no input.": "Service worker, araçlar bağlantı olmadan da çalışsın diye sitenin kendi dosyalarını saklar. İçinde hiçbir girdi bulunmaz.",
    "What you give a tool": "Bir araca verdikleriniz",
    "Text and files": "Metin ve dosyalar",
    "are read in the browser and stay in the page until you close or reload it.": "tarayıcıda okunur ve sayfayı kapatana ya da yenileyene kadar sayfada kalır.",
    "The camera": "Kamera",
    "(QR Code Reader) starts only when you press “Scan with camera”, and stops when a code is read, when you press Stop or when you leave the tab. Frames are never stored or sent.": "(QR Kod Okuyucu) yalnızca “Kamerayla tara”ya bastığınızda başlar; bir kod okunduğunda, Durdur'a bastığınızda ya da sekmeden ayrıldığınızda kapanır. Kareler asla saklanmaz ya da gönderilmez.",
    "The camera and microphone tests": "Kamera ve mikrofon testleri",
    "start a device only when you press “Start camera” or “Start microphone” and your browser grants permission. The device turns off when you press Stop, switch tabs or leave the page. Video and sound are never sent: test photos and the five-second recording stay in the page until you reload it, and reach your device only when you download them. Testing never plays the microphone through your speakers.": "bir cihazı yalnızca “Kamerayı başlat” ya da “Mikrofonu başlat”a bastığınızda ve tarayıcınız izin verdiğinde açar. Cihaz, Durdur'a bastığınızda, sekme değiştirdiğinizde ya da sayfadan ayrıldığınızda kapanır. Görüntü ve ses asla gönderilmez: test fotoğrafları ve beş saniyelik kayıt, sayfayı yenileyene kadar sayfada kalır ve yalnızca indirdiğinizde cihazınıza kaydedilir. Test sırasında mikrofon sesi hoparlörlerden çalınmaz.",
    "The screen recorder": "Ekran kaydedici",
    "captures only what you choose in the browser's sharing prompt, after you press “Start recording”, and the microphone only when you tick it and allow it. Capture stops when you press Stop or the browser's Stop sharing button. Recordings are never sent: they stay in the page until you reload it, and reach your device only when you download them.": "yalnızca “Kaydı başlat”a bastıktan sonra tarayıcının paylaşım penceresinde seçtiğiniz şeyi yakalar; mikrofonu ise yalnızca onu işaretleyip izin verdiğinizde kullanır. Yakalama, Durdur'a ya da tarayıcının Paylaşımı durdur düğmesine bastığınızda sona erer. Kayıtlar asla gönderilmez: sayfayı yenileyene kadar sayfada kalır ve cihazınıza yalnızca onları indirdiğinizde ulaşır.",
    "Game controllers": "Oyun kumandaları",
    "(Gamepad Tester) are read only while the page is open, and browsers show a controller to a page only after you press one of its buttons. Its name, buttons and sticks are shown on the page and never stored or sent.": "(Gamepad Testi) yalnızca sayfa açıkken okunur; tarayıcılar bir kumandayı sayfaya ancak düğmelerinden birine bastığınızda gösterir. Kumandanın adı, düğmeleri ve çubukları sayfada gösterilir; asla saklanmaz ya da gönderilmez.",
    "Keys, touches and device details": "Tuşlar, dokunmalar ve cihaz bilgileri",
    "(Keyboard Test, Touch Screen Test, Browser and Device Info) are read in the page without asking for a permission. Keys you press, lines you draw and the device report are never stored or sent; the report leaves the page only when you copy or download it.": "(Klavye Testi, Dokunmatik Ekran Testi, Tarayıcı ve Cihaz Bilgisi) izin istenmeden sayfada okunur. Bastığınız tuşlar, çizdiğiniz çizgiler ve cihaz raporu asla saklanmaz ya da gönderilmez; rapor sayfadan yalnızca onu kopyaladığınızda ya da indirdiğinizde çıkar.",
    "The clipboard": "Pano",
    "is written only when you press a Copy button.": "yalnızca bir Kopyala düğmesine bastığınızda yazılır.",
    "Share links": "Paylaşım bağlantıları",
    "(“Copy link”) put the tool's input after the": "(“Bağlantıyı kopyala”) aracın girdisini adresteki",
    "in the address. Browsers do not send that part to a server, but anyone you give the link to can read the input, and chat apps or your browser history may keep it. Do not share secrets this way.": "işaretinden sonraya koyar. Tarayıcılar bu kısmı sunucuya göndermez; ancak bağlantıyı verdiğiniz herkes girdiyi okuyabilir, sohbet uygulamaları ya da tarayıcı geçmişiniz onu saklayabilir. Gizli bilgileri bu yolla paylaşmayın.",
    "The website host": "Sitenin barındırıcısı",
    "The site is served by GitHub Pages. Like any web host, GitHub may log standard request details such as your IP address, the page address and your browser's name. The part after": "Site GitHub Pages üzerinden sunulur. Her web barındırıcısı gibi GitHub da IP adresiniz, sayfa adresi ve tarayıcınızın adı gibi standart istek bilgilerini kaydedebilir. Adresteki",
    "is never among them.": "işaretinden sonraki kısım hiçbir zaman bunlara dahil değildir.",
    "Toolkit does not receive or use these logs; see the": "Toolkit bu kayıtları almaz ve kullanmaz; ayrıntılar için bkz.",
    "GitHub General Privacy Statement": "GitHub Genel Gizlilik Bildirimi",
    "Links to other sites": "Diğer sitelere bağlantılar",
    "Links to GitHub and Buy Me a Coffee open those sites, which have their own privacy policies.": "GitHub ve Buy Me a Coffee bağlantıları o siteleri açar; onların kendi gizlilik politikaları vardır.",
    "Questions": "Sorular",
    "Open an issue on GitHub": "GitHub'da bir issue açın",
    "Last updated 10 December 2026.": "Son güncelleme: 10 Aralık 2026.",
    "Privacy": "Gizlilik",
    'A new version of Toolkit is ready.': "Toolkit'in yeni sürümü hazır.",
    'Reload': 'Yenile',
    'Copy link': 'Bağlantıyı kopyala',
    'Open file': 'Dosya aç',
    'Opened {{name}}.': '{{name}} açıldı.',
    '{{name}} is larger than 5 MB.': '{{name}} 5 MB\'tan büyük.',
    '{{name}} could not be read.': '{{name}} okunamadı.',
    'Copied to the clipboard.': 'Panoya kopyalandı.',
    'Copy failed. Select the text and copy it.': 'Kopyalanamadı. Metni seçip kopyalayın.',
    'Nothing to download yet.': 'Henüz indirilecek bir şey yok.',
    'Downloaded {{name}}.': '{{name}} indirildi.',
    'Link copied. Anyone who opens it sees this input.': 'Bağlantı kopyalandı. Açan herkes bu girdiyi görür.',
    'Copy failed. Copy the link from the address bar.': 'Kopyalanamadı. Bağlantıyı adres çubuğundan kopyalayın.',
    'Fill in the tool before sharing it.': 'Paylaşmadan önce aracı doldurun.',
    'This input is too long to share as a link.': 'Bu girdi bağlantıyla paylaşmak için çok uzun.',
    'This shared link is broken or incomplete.': 'Bu paylaşılan bağlantı bozuk ya da eksik.',
    'Loaded the input from the shared link.': 'Paylaşılan bağlantıdaki girdi yüklendi.',
    'Close keyboard shortcuts': 'Klavye kısayollarını kapat',
    'Search the tools on this page': 'Bu sayfadaki araçlarda ara',
    'Run the tool from one of its fields': 'Aracı alanlarından birindeyken çalıştır',
    'Close a window or menu': 'Açık pencereyi veya menüyü kapat',
    'Show these shortcuts': 'Bu kısayolları göster',
    'Find a tool (Ctrl/Cmd + K)': 'Araç bul (Ctrl/Cmd + K)',
    'Search all {{count}} utilities': '{{count}} aracın tümünde ara',
    'Clear recent': 'Son kullanılanları temizle',
    'Close tool finder': 'Araç bulucuyu kapat',
    'Try “JSON”, “password”, or “QR”…': '“JSON”, “parola” veya “QR” arayın…',
    'Matching tools': 'Eşleşen araçlar',
    'Recently used tools: stored only in this browser': 'Son kullanılan araçlar: yalnızca bu tarayıcıda saklanır',
    'No tools found. Try a different keyword.': 'Araç bulunamadı. Başka bir anahtar kelime deneyin.',
    'No matching tools': 'Eşleşen araç yok',
    'Loading tools…': 'Araçlar yükleniyor…',
    'The tool list could not be loaded. Check your connection and try again.': 'Araç listesi yüklenemedi. Bağlantınızı kontrol edip yeniden deneyin.',
    'Tool list unavailable': 'Araç listesi kullanılamıyor',
    '{{count}} matching tool': '{{count}} eşleşen araç',
    '{{count}} matching tools': '{{count}} eşleşen araç',
    '{{count}} suggested tools': '{{count}} önerilen araç',
    'navigate': 'gezin',
    'open': 'aç',
    'close': 'kapat',

    // Categories
    'Security': 'Güvenlik',
    'Security & Crypto': 'Güvenlik ve Kripto',
    'Encoding': 'Kodlama',
    'Encoding & Decoding': 'Kodlama ve Kod Çözme',
    'Dev Tools': 'Geliştirici Araçları',
    'Data': 'Veri',
    'CSS & Color': 'CSS ve Renk',
    'Developer Tools': 'Geliştirici Araçları',
    'Text Tools': 'Metin Araçları',
    'Generators': 'Oluşturucular',
    'Converters': 'Dönüştürücüler',
    'Web Utils': 'Web Araçları',
    'Media': 'Medya',
    'Analysis': 'Analiz',
    'All analysis tools': 'Tüm analiz araçları',

    // Shared buttons, fields and messages
    'Input': 'Girdi',
    'Input Text': 'Girdi Metni',
    'Output': 'Çıktı',
    'Result': 'Sonuç',
    'Key': 'Anahtar',
    'Value': 'Değer',
    'Unit': 'Birim',
    'Format': 'Biçimlendir',
    'Minify': 'Küçült',
    'Validate': 'Doğrula',
    'Convert': 'Dönüştür',
    'Generate': 'Oluştur',
    'Calculate': 'Hesapla',
    'Preview': 'Önizle',
    'Copy': 'Kopyala',
    'Copy Output': 'Çıktıyı Kopyala',
    'Copy result': 'Sonucu kopyala',
    'Copy output': 'Çıktıyı kopyala',
    'Clear': 'Temizle',
    'Reset': 'Sıfırla',
    'Download': 'İndir',
    'Upload': 'Yükle',
    'Open': 'Aç',
    'Close': 'Kapat',
    'Save': 'Kaydet',
    'Load': 'Yükle',
    'Search': 'Ara',
    'Replace': 'Değiştir',
    'Remove': 'Kaldır',
    'Add': 'Ekle',
    'Random': 'Rastgele',
    'Random Color': 'Rastgele Renk',
    'Verify': 'Doğrula',
    'Encode →': 'Kodla →',
    '← Decode': '← Kodu Çöz',
    'Encode': 'Kodla',
    'Decode': 'Kodu Çöz',
    'Text → Binary': 'Metin → İkili',
    'Binary → Text': 'İkili → Metin',
    'Result will appear here…': 'Sonuç burada görünecek…',
    'Result will appear here...': 'Sonuç burada görünecek...',
    'Enter text or Base64 string…': 'Metin veya Base64 dizgesi girin…',
    'Enter text or Base32 string…': 'Metin veya Base32 dizgesi girin…',
    'Enter text or binary string…': 'Metin veya ikili dizge girin…',
    'Copy to clipboard': 'Panoya kopyala',
    'Copied!': 'Kopyalandı!',
    'Error': 'Hata',
    'Success': 'Başarılı',
    'Loading…': 'Yükleniyor…',
    'Select a file': 'Dosya seçin',
    'Choose a file': 'Dosya seçin',
    'Drop a file here': 'Dosyayı buraya bırakın',
    'Password': 'Parola',
    'Length': 'Uzunluk',
    'Width': 'Genişlik',
    'Height': 'Yükseklik',
    'Color': 'Renk',
    'Background': 'Arka plan',
    'Text Color': 'Metin rengi',
    'Options': 'Seçenekler',
    'Settings': 'Ayarlar',
    'Lowercase': 'Küçük harf',
    'Uppercase': 'Büyük harf',
    'Numbers': 'Sayılar',
    'Symbols': 'Semboller',
    'Alphabetical': 'Alfabetik',
    'Numeric': 'Sayısal',
    'Ascending': 'Artan',
    'Descending': 'Azalan',
    'Yes': 'Evet',
    'No': 'Hayır',
    'From': 'Başlangıç',
    'To': 'Bitiş',
    'Name': 'Ad',
    'Description': 'Açıklama',
    'Type': 'Tür',
    'Size': 'Boyut',
    'Date': 'Tarih',
    'Time': 'Saat',
    'URL': 'URL',
    'Example': 'Örnek',
    'Examples': 'Örnekler',
    'How it works': 'Nasıl çalışır?',
    'About': 'Hakkında',
    'Back': 'Geri',
    'Next': 'İleri',
    'Generator': 'Oluşturucu',
    'Converter': 'Dönüştürücü',
    'Encoder / Decoder': 'Kodlayıcı / Kod Çözücü',
    'Formatter': 'Biçimlendirici',
    'Validator': 'Doğrulayıcı',
    'Previewer': 'Önizleyici',
    'Checker': 'Denetleyici',
    'Parser': 'Ayrıştırıcı',
    'Reader': 'Okuyucu',
    'Optimizer': 'İyileştirici',
    'Click Generate': 'Oluştur düğmesine tıklayın',
    'Generate Hash': 'Hash Oluştur',
    'Generate Hashes': 'Hash Değerlerini Oluştur',
    'Hashing…': 'Hash oluşturuluyor…',
    'Verifying…': 'Doğrulanıyor…',
    'Valid JSON ✓': 'Geçerli JSON ✓',
    'Invalid JSON ✗': 'Geçersiz JSON ✗',
    '✓ Valid JSON': '✓ Geçerli JSON',
    '✕ Invalid JSON': '✕ Geçersiz JSON',
    'Reading file…': 'Dosya okunuyor…',
    'Computing hashes…': 'Hash değerleri hesaplanıyor…',
    'Hashing a large file in parts…': 'Büyük dosya parça parça hesaplanıyor…',
    'Invalid': 'Geçersiz',
    'Generate SHA family digests from any text input using the Web Crypto API.': 'Web Crypto API ile herhangi bir metin girdisinden SHA ailesi özetleri oluşturun.',
    'Type or paste text to hash…': 'Hash oluşturmak için metin yazın veya yapıştırın…',
    'Text to hash': 'Hash oluşturulacak metin',
    'Hash Generator Tool': 'Hash Oluşturucu Aracı',
    'Hash results': 'Hash sonuçları',

    // Tool feedback and validation messages
    'Array is empty.': 'Dizi boş.',
    'Both fields are empty': 'Her iki alan da boş.',
    'CSS minified!': 'CSS küçültüldü!',
    'CSV needs at least a header and one data row.': 'CSV için en az bir başlık ve bir veri satırı gerekir.',
    'Checksums computed!': 'Sağlama toplamları hesaplandı!',
    'Cleared': 'Temizlendi',
    'Cleared all UUIDs': 'Tüm UUID’ler temizlendi',
    'Code point out of range.': 'Kod noktası aralık dışında.',
    'Converted to CSV!': 'CSV’ye dönüştürüldü!',
    'Converted to JSON!': 'JSON’a dönüştürüldü!',
    'Converted to YAML!': 'YAML’ye dönüştürüldü!',
    'Copy failed, please copy manually': 'Kopyalama başarısız oldu, lütfen elle kopyalayın',
    'Copy not supported in this browser': 'Kopyalama bu tarayıcıda desteklenmiyor',
    'Decoded from Base32!': 'Base32 kodu çözüldü!',
    'Decoded from binary!': 'İkili kod çözüldü!',
    'Decoded from hex!': 'Hex kodu çözüldü!',
    'Downloaded!': 'İndirildi!',
    'Downloaded fake-data.': 'Sahte veri indirildi.',
    'Enter a code point value.': 'Bir kod noktası değeri girin.',
    'Enter a password first': 'Önce bir parola girin',
    'Enter a search term': 'Bir arama terimi girin',
    'Enter a valid Unix timestamp': 'Geçerli bir Unix zaman damgası girin',
    'Enter at least one UUID.': 'En az bir UUID girin.',
    'Enter at least one value': 'En az bir değer girin',
    'Enter both password and hash': 'Parolayı ve hash değerini girin',
    'Enter some text first.': 'Önce bir metin girin.',
    'Failed to read file.': 'Dosya okunamadı.',
    'HMAC generated!': 'HMAC oluşturuldu!',
    'HTML decoded!': 'HTML kodu çözüldü!',
    'HTML encoded!': 'HTML kodlandı!',
    'HTML minified!': 'HTML küçültüldü!',
    'Image copied!': 'Görüntü kopyalandı!',
    'Image is too large (max 10MB)': 'Görüntü çok büyük (en fazla 10 MB)',
    'Input is empty': 'Girdi boş',
    'Input is empty.': 'Girdi boş.',
    'Invalid Base64 image data': 'Geçersiz Base64 görüntü verisi',
    'Invalid SVG': 'Geçersiz SVG',
    'Invalid URL': 'Geçersiz URL',
    'Invalid bcrypt hash format': 'Geçersiz bcrypt hash biçimi',
    'Invalid code point value.': 'Geçersiz kod noktası değeri.',
    'Invalid date': 'Geçersiz tarih',
    'Invalid timestamp': 'Geçersiz zaman damgası',
    'JS minified (basic)!': 'JS küçültüldü (temel)!',
    'JSON is valid ✓': 'JSON geçerli ✓',
    'JSON minified!': 'JSON küçültüldü!',
    'JSON must be an array of objects.': 'JSON, nesnelerden oluşan bir dizi olmalıdır.',
    'Keys sorted!': 'Anahtarlar sıralandı!',
    'Line numbers added': 'Satır numaraları eklendi',
    'Line numbers removed': 'Satır numaraları kaldırıldı',
    '✓ Objects are identical.': '✓ İki JSON değeri aynı.',
    'The input is empty: these are the hashes of empty text.': 'Girdi boş: bunlar boş metnin hash değerleri.',
    'Min must be ≤ Max': 'Minimum değer maksimum değerden büyük olamaz',
    'No QR code to copy': 'Kopyalanacak QR kodu yok',
    'No QR code to download': 'İndirilecek QR kodu yok',
    'Nothing to copy': 'Kopyalanacak bir şey yok',
    'Nothing to copy.': 'Kopyalanacak bir şey yok.',
    'Nothing to download': 'İndirilecek bir şey yok',
    'Nothing to download.': 'İndirilecek bir şey yok.',
    'Paste or upload an SVG first': 'Önce bir SVG yapıştırın veya yükleyin',
    'Please enter CSS.': 'Lütfen CSS girin.',
    'Please enter CSV.': 'Lütfen CSV girin.',
    'Please enter HTML.': 'Lütfen HTML girin.',
    'Please enter JSON to minify.': 'Küçültmek için JSON girin.',
    'Please enter JSON to process': 'İşlemek için JSON girin',
    'Please enter JSON to validate.': 'Doğrulamak için JSON girin.',
    'Please enter JSON.': 'Lütfen JSON girin.',
    'Please enter JavaScript.': 'Lütfen JavaScript girin.',
    'Please enter SQL.': 'Lütfen SQL girin.',
    'Please enter XML.': 'Lütfen XML girin.',
    'Please enter YAML.': 'Lütfen YAML girin.',
    'Please enter a JWT token': 'Lütfen bir JWT belirteci girin',
    'Please enter a message.': 'Lütfen bir ileti girin.',
    'Please enter a secret key.': 'Lütfen gizli anahtarı girin.',
    'Please enter a value to look up.': 'Sorgulamak için bir değer girin.',
    'Please enter some text to hash': 'Hash oluşturmak için metin girin',
    'Please fill both JSON inputs.': 'Her iki JSON alanını da doldurun.',
    'Please fill in the required fields': 'Lütfen zorunlu alanları doldurun',
    'Please select an image file': 'Lütfen bir görüntü dosyası seçin',
    'Please upload a valid image file': 'Lütfen geçerli bir görüntü dosyası yükleyin',
    'QR code decoded!': 'QR kodu çözüldü!',
    'QR code generated!': 'QR kodu oluşturuldu!',
    'QR library not loaded yet, please try again': 'QR kitaplığı henüz yüklenmedi, lütfen tekrar deneyin',
    'QR reader library not loaded yet': 'QR okuyucu kitaplığı henüz yüklenmedi',
    'ROT13 applied!': 'ROT13 uygulandı!',
    'The range holds fewer values than the count, so they cannot all be different.': 'Aralıkta adetten az değer var; hepsi birbirinden farklı olamaz.',
    'Enter numbers for the minimum and maximum.': 'Minimum ve maksimum için sayı girin.',
    'No whole number lies between the minimum and maximum.': 'Minimum ile maksimum arasında tam sayı yok.',
    'No number with these decimal places lies between the minimum and maximum.': 'Minimum ile maksimum arasında bu ondalık basamakta sayı yok.',
    'The range is too large: keep it under 9,007,199,254,740,991 steps.': 'Aralık çok büyük: 9.007.199.254.740.991 adımın altında tutun.',
    'SQL formatted!': 'SQL biçimlendirildi!',
    'Select a date and time': 'Bir tarih ve saat seçin',
    'Select at least one algorithm.': 'En az bir algoritma seçin.',
    'Select at least one character type': 'En az bir karakter türü seçin',
    'Select at least one charset': 'En az bir karakter kümesi seçin',
    'Select at least one field': 'En az bir alan seçin',
    'Emails use domains reserved for examples, such as example.com, and phone numbers use 555-0100 to 555-0199, set aside for fiction, so no real person is reached.': 'E-postalar example.com gibi örnekler için ayrılmış alan adlarını, telefon numaraları da kurgu için ayrılmış 555-0100 ile 555-0199 aralığını kullanır; böylece gerçek bir kişiye ulaşılmaz.',
    'XML formatted!': 'XML biçimlendirildi!',
    'XML minified!': 'XML küçültüldü!',

    // Tool names, also used by the home cards and command palette
    'Password Generator': 'Parola Oluşturucu',
    'Hash Generator': 'Hash Oluşturucu',
    'JWT Decoder': 'JWT Kod Çözücü',
    'Bcrypt Hash Generator': 'Bcrypt Hash Oluşturucu',
    'HMAC Generator': 'HMAC Oluşturucu',
    'Password Strength Checker': 'Parola Gücü Denetleyicisi',
    'Random Token Generator': 'Rastgele Belirteç Oluşturucu',
    'UUID Validator': 'UUID Doğrulayıcı',
    'File Checksum Tool': 'Dosya Sağlama Toplamı Hesaplayıcı',
    'Base64 Encode / Decode': 'Base64 Kodlama / Kod Çözme',
    'URL Encoder / Decoder': 'URL Kodlayıcı / Kod Çözücü',
    'Case Converter': 'Büyük/Küçük Harf Dönüştürücü',
    'Base32 Encoder / Decoder': 'Base32 Kodlayıcı / Kod Çözücü',
    'Hex Encoder / Decoder': 'Hex Kodlayıcı / Kod Çözücü',
    'HTML Encode / Decode': 'HTML Kodlama / Kod Çözme',
    'Binary Text Converter': 'İkili Metin Dönüştürücü',
    'ASCII Converter': 'ASCII Dönüştürücü',
    'ROT13 Encoder / Decoder': 'ROT13 Kodlayıcı / Kod Çözücü',
    'JSON Formatter': 'JSON Biçimlendirici',
    'JSON Minifier': 'JSON Küçültücü',
    'JSON Validator': 'JSON Doğrulayıcı',
    'JSON to YAML': 'JSON → YAML',
    'YAML to JSON': 'YAML → JSON',
    'JSON to CSV': 'JSON → CSV',
    'CSV to JSON': 'CSV → JSON',
    'JSON Diff Tool': 'JSON Karşılaştırma Aracı',
    'JSON Sorter': 'JSON Sıralayıcı',
    'Regex Tester': 'Regex Test Aracı',
    'Markdown Previewer': 'Markdown Önizleyici',
    'Text Diff Checker': 'Metin Fark Denetleyicisi',
    'SQL Formatter': 'SQL Biçimlendirici',
    'XML Formatter': 'XML Biçimlendirici',
    'HTML Minifier': 'HTML Küçültücü',
    'CSS Minifier': 'CSS Küçültücü',
    'JavaScript Minifier': 'JavaScript Küçültücü',
    'HTTP Status Code Lookup': 'HTTP Durum Kodu Sorgulama',
    'MIME Type Lookup': 'MIME Türü Sorgulama',
    'Word Counter': 'Kelime Sayacı',
    'Text Sorter': 'Metin Sıralama Aracı',
    'Remove Duplicate Lines': 'Yinelenen Satırları Kaldır',
    'Line Numbering Tool': 'Satır Numaralandırma Aracı',
    'Text Reverser': 'Metin Ters Çevirme Aracı',
    'Slug Generator': 'Slug Oluşturucu',
    'Random String Generator': 'Rastgele Dizge Oluşturucu',
    'Text Cleaner': 'Metin Temizleyici',
    'Find and Replace Tool': 'Bul ve Değiştir Aracı',
    'UUID Generator': 'UUID Oluşturucu',
    'Lorem Ipsum': 'Lorem Ipsum',
    'QR Code Generator': 'QR Kod Oluşturucu',
    'Gradient Generator': 'Gradyan Oluşturucu',
    'Color Palette Generator': 'Renk Paleti Oluşturucu',
    'Random Number Generator': 'Rastgele Sayı Oluşturucu',
    'Random Color Generator': 'Rastgele Renk Oluşturucu',
    'Random Name Generator': 'Rastgele Ad Oluşturucu',
    'Fake Data Generator': 'Sahte Veri Oluşturucu',
    'Timestamp Converter': 'Zaman Damgası Dönüştürücü',
    'Color Converter': 'Renk Dönüştürücü',
    'Unit Converter (px/rem/em)': 'Birim Dönüştürücü (px/rem/em)',
    'Temperature Converter': 'Sıcaklık Dönüştürücü',
    'Bytes Converter': 'Bayt Dönüştürücü',
    'Number Base Converter': 'Sayı Tabanı Dönüştürücü',
    'Percentage Calculator': 'Yüzde Hesaplayıcı',
    'Aspect Ratio Calculator': 'En-Boy Oranı Hesaplayıcı',
    'URL Parser': 'URL Ayrıştırıcı',
    'Meta Tag Generator': 'Meta Etiket Oluşturucu',
    'Open Graph Tag Generator': 'Open Graph Etiket Oluşturucu',
    'Query String Parser': 'Sorgu Dizgesi Ayrıştırıcı',
    'URL Builder': 'URL Oluşturucu',
    'User Agent Parser': 'User-Agent Ayrıştırıcı',
    'Robots.txt Generator': 'Robots.txt Oluşturucu',
    'QR Code Reader': 'QR Kod Okuyucu',
    'Image to Base64': 'Görüntü → Base64',
    'Base64 to Image': 'Base64 → Görüntü',
    'Image Metadata Viewer': 'Görüntü Meta Verisi Görüntüleyici',
    'SVG Optimizer': 'SVG İyileştirici',
    'Choose SVG file': 'SVG dosyası seç',
    'No file selected': 'Dosya seçilmedi',
    'Favicon Generator': 'Favicon Oluşturucu',
    'Image Dimension Checker': 'Görüntü Boyut Denetleyicisi',
    'QR Batch Generator': 'Toplu QR Kod Oluşturucu'
  });

  // TRANSLATE-PATTERN:START
  /* Turkish for English strings that carry numbers or variable parts. */
  // "19.4" becomes "%19,4" and "-3.2" becomes "-%3,2": Turkish puts the sign before the number.
  function turkishPercent(number) {
    const digits = number.replace(/^-/, '').replace('.', ',');
    return (number.startsWith('-') ? '-%' : '%') + digits;
  }

  function translatePattern(key, t) {
    // The browser's own JSON.parse messages (Firefox, Chromium, Safari) are English: say in Turkish that the JSON
    // is not valid and where, and keep the browser's detail. An optional "Name: " prefix is translated, unless it
    // says the same. Text already translated comes by again when it is put on the page: leave it as it is.
    if (/^(?:[^:"]{1,40}: )?Geçersiz JSON(?:,| \()/.test(key)) return key;
    let match = key.match(/^(?:([^:"]{1,40}): )?((?:JSON\.parse: |JSON Parse error: ).+|.*(?:" is not valid JSON\b|Unexpected end of JSON input| (?:in|after) JSON at position \d+).*)$/s);
    if (match) {
      const detail = match[2];
      const where = detail.match(/\bline (\d+),? column (\d+)/i);
      const reason = detail.replace(/^JSON\.parse: |^JSON Parse error: /, '').replace(/ at line \d+ column \d+ of the JSON data$/, '').replace(/ \(Line \d+, Column \d+\)$/, '')
        .replace(/( after JSON| in JSON) at position \d+ \(line \d+ column \d+\)$/, (_, place) => (place === ' in JSON' ? '' : place));
      return `${match[1] && match[1] !== 'Invalid JSON' ? `${t(match[1])}: ` : ''}Geçersiz JSON${where ? `, satır ${where[1]}, sütun ${where[2]}` : ''} (${reason})`;
    }
    match = key.match(/^Search (\d+) tools…$/);
    if (match) return `${match[1]} araç ara…`;
    match = key.match(/^Browse (\d+) Tools$/);
    if (match) return `${match[1]} Araca Göz At`;
    match = key.match(/^(\d+) Tools$/);
    if (match) return `${match[1]} Araç`;
    match = key.match(/^(\d+) matching tools?$/);
    if (match) return `${match[1]} eşleşen araç`;
    match = key.match(/^(\d+) suggested tools$/);
    if (match) return `${match[1]} önerilen araç`;
    match = key.match(/^(\d+) tokens? generated!$/);
    if (match) return `${match[1]} belirteç oluşturuldu!`;
    match = key.match(/^Generated (\d+) (record\(s\)|string\(s\)|name\(s\)|number\(s\))$/);
    if (match) {
      const nouns = {
        'record(s)': 'kayıt',
        'string(s)': 'dizge',
        'name(s)': 'ad',
        'number(s)': 'sayı'
      };
      return `${match[1]} ${nouns[match[2]]} oluşturuldu`;
    }
    match = key.match(/^(\d+) UUIDs?$/);
    if (match) return `${match[1]} UUID`;
    match = key.match(/^(\d+) min$/);
    if (match) return `${match[1]} dakika`;
    match = key.match(/^(\d+) images?$/);
    if (match) return `${match[1]} görsel`;
    match = key.match(/^(\d+) valid \/ (\d+) invalid$/);
    if (match) return `${match[1]} geçerli / ${match[2]} geçersiz`;
    match = key.match(/^(\d+) match(?:es)? replaced\.$/);
    if (match) return `${match[1]} eşleşme değiştirildi.`;
    match = key.match(/^(\d+) replacement\(s\) made$/);
    if (match) return `${match[1]} değiştirme yapıldı`;
    match = key.match(/^\+ (\d+) additions?$/);
    if (match) return `+ ${match[1]} ekleme`;
    match = key.match(/^− (\d+) deletions?$/);
    if (match) return `− ${match[1]} silme`;
    match = key.match(/^≡ (\d+) unchanged$/);
    if (match) return `≡ ${match[1]} değişmeyen`;
    match = key.match(/^(\d+) items?$/);
    if (match) return `${match[1]} öğe`;
    match = key.match(/^(\d+) keys?$/);
    if (match) return `${match[1]} anahtar`;
    match = key.match(/^Show (\d+) more of (\d+)$/);
    if (match) return `${match[2]} öğeden ${match[1]} tanesini daha göster`;
    match = key.match(/^Opened the first (\d+) levels\.$/);
    if (match) return `İlk ${match[1]} düzey açıldı.`;
    match = key.match(/^Line (\d+): (.+)$/);
    if (match) return `${match[1]}. satır: ${t(match[2])}`;
    match = key.match(/^Duplicate key "(.*)"\.$/);
    if (match) return `"${match[1]}" anahtarı iki kez yazılmış.`;
    match = key.match(/^Unknown alias \*(.+)\.$/);
    if (match) return `Bilinmeyen takma ad *${match[1]}.`;
    match = key.match(/^(.+) has no JSON equivalent\.$/);
    if (match) return `${match[1]} değerinin JSON karşılığı yok.`;
    match = key.match(/^(.+) is too large to convert exactly\.$/);
    if (match) return `${match[1]} tam olarak dönüştürülemeyecek kadar büyük.`;
    match = key.match(/^Unknown escape \\(.) in a double-quoted string\.$/);
    if (match) return `Çift tırnaklı dizede bilinmeyen kaçış: \\${match[1]}.`;
    match = key.match(/^(\d+) match\(es\) replaced\.(?: \((.+)\))?$/);
    if (match) return `${match[1]} eşleşme değiştirildi.` + (match[2] ? ` (${match[2].replace(/Rule (\d+)/g, 'Kural $1')})` : '');
    match = key.match(/^Rule (\d+): (.+)$/);
    if (match) return `Kural ${match[1]}: ${t(match[2])}`;
    match = key.match(/^(\d+) problem\(s\):$/);
    if (match) return `${match[1]} sorun:`;
    match = key.match(/^The first (\d+) problems:$/);
    if (match) return `İlk ${match[1]} sorun:`;
    match = key.match(/^Expected (.+), found (.+)\.$/);
    if (match) return `${match[1].replace(/ or /g, ' ya da ')} bekleniyordu, ${match[2]} bulundu.`;
    match = key.match(/^Must be at least (\d+) characters long\.$/);
    if (match) return `En az ${match[1]} karakter olmalı.`;
    match = key.match(/^Must be at most (\d+) characters long\.$/);
    if (match) return `En fazla ${match[1]} karakter olmalı.`;
    match = key.match(/^Must be one of (.+)\.$/);
    if (match) return `Şunlardan biri olmalı: ${match[1]}.`;
    match = key.match(/^Must be at least (.+)\.$/);
    if (match) return `En az ${match[1]} olmalı.`;
    match = key.match(/^Must be at most (.+)\.$/);
    if (match) return `En fazla ${match[1]} olmalı.`;
    match = key.match(/^Must be more than (.+)\.$/);
    if (match) return `${match[1]} değerinden büyük olmalı.`;
    match = key.match(/^Must be less than (.+)\.$/);
    if (match) return `${match[1]} değerinden küçük olmalı.`;
    match = key.match(/^Must be a multiple of (.+)\.$/);
    if (match) return `${match[1]} değerinin katı olmalı.`;
    match = key.match(/^Must match the pattern (.+)\.$/);
    if (match) return `${match[1]} kalıbına uymalı.`;
    match = key.match(/^Must be (.+)\.$/);
    if (match) return `${match[1]} olmalı.`;
    match = key.match(/^Is not a valid (.+)\.$/);
    if (match) return `Geçerli bir ${match[1]} değil.`;
    match = key.match(/^Must have at least (\d+) items\.$/);
    if (match) return `En az ${match[1]} öğe olmalı.`;
    match = key.match(/^Must have at most (\d+) items\.$/);
    if (match) return `En fazla ${match[1]} öğe olmalı.`;
    match = key.match(/^Item (\d+) repeats an earlier item\.$/);
    if (match) return `${match[1]}. öğe önceki bir öğeyi tekrarlıyor.`;
    match = key.match(/^Must contain at least (\d+) matching items?\.$/);
    if (match) return `En az ${match[1]} uygun öğe içermeli.`;
    match = key.match(/^Must contain at most (\d+) matching items\.$/);
    if (match) return `En fazla ${match[1]} uygun öğe içermeli.`;
    match = key.match(/^Must have at least (\d+) properties\.$/);
    if (match) return `En az ${match[1]} özellik olmalı.`;
    match = key.match(/^Must have at most (\d+) properties\.$/);
    if (match) return `En fazla ${match[1]} özellik olmalı.`;
    match = key.match(/^Missing required property "(.*)"\.$/);
    if (match) return `Zorunlu "${match[1]}" özelliği eksik.`;
    match = key.match(/^"(.*)" needs "(.*)" too\.$/);
    if (match) return `"${match[1]}" varsa "${match[2]}" de olmalı.`;
    match = key.match(/^Property name "(.*)" is not allowed\.$/);
    if (match) return `"${match[1]}" özellik adına izin verilmiyor.`;
    match = key.match(/^Property "(.*)" is not allowed\.$/);
    if (match) return `"${match[1]}" özelliğine izin verilmiyor.`;
    match = key.match(/^Matches (\d+) schemas; exactly one is allowed \(oneOf\)\.$/);
    if (match) return `${match[1]} şemaya uyuyor; yalnızca biri olmalı (oneOf).`;
    match = key.match(/^The schema refers to (.+), which it does not contain\.$/);
    if (match) return `Şema ${match[1]} adresine başvuruyor, ama böyle bir yer içermiyor.`;
    match = key.match(/^The schema pattern (.+) is not a valid regular expression\.$/);
    if (match) return `Şemadaki ${match[1]} kalıbı geçerli bir düzenli ifade değil.`;
    match = key.match(/^Title: (\d+) characters \(up to 60 show in full\)\.$/);
    if (match) return `Başlık: ${match[1]} karakter (60’a kadarı tam görünür).`;
    match = key.match(/^Description: (\d+) characters \(up to 155 show in full\)\.$/);
    if (match) return `Açıklama: ${match[1]} karakter (155’e kadarı tam görünür).`;
    match = key.match(/^Chosen image: (\d+) × (\d+) px \(1200 × 630, about 1\.91:1, suits every platform\)\.$/);
    if (match) return `Seçilen görsel: ${match[1]} × ${match[2]} px (1200 × 630, yaklaşık 1,91:1, her platforma uyar).`;
    match = key.match(/^Saved without metadata, (.+) smaller\.$/);
    if (match) return `Meta veri olmadan kaydedildi, ${match[1]} daha küçük.`;
    match = key.match(/^Network: (.+)$/);
    if (match) return `Ağ: ${match[1]}`;
    match = key.match(/^(\d+) digits \((.+) uses (.+)\)$/);
    if (match) return `${match[1]} hane (${match[2]}: ${match[3].replace(/, /g, ', ')} hane)`;
    match = key.match(/^(\d+) digits \(cards have 12 to 19\)$/);
    if (match) return `${match[1]} hane (kartlarda 12 ile 19 arası)`;
    match = key.match(/^Check digit is wrong \(Luhn\): the last digit would be (\d)\.$/);
    if (match) return `Kontrol hanesi yanlış (Luhn): son hane ${match[1]} olmalıydı.`;
    match = key.match(/^Security code: (\d) digits, on the front of the card\.$/);
    if (match) return `Güvenlik kodu: ${match[1]} hane, kartın ön yüzünde.`;
    match = key.match(/^Security code: (\d) digits\.$/);
    if (match) return `Güvenlik kodu: ${match[1]} hane.`;
    match = key.match(/^(.+) uses one time zone\.$/);
    if (match) return `${match[1]} tek bir saat dilimi kullanır.`;
    match = key.match(/^(.+) uses (\d+) time zones\.$/);
    if (match) return `${match[1]} ${match[2]} saat dilimi kullanır.`;
    match = key.match(/^(\d+) cleaned, (\d+) skipped, (.+) of metadata removed\.$/);
    if (match) return `${match[1]} temizlendi, ${match[2]} atlandı, ${match[3]} meta veri kaldırıldı.`;
    match = key.match(/^(\d+) ports$/);
    if (match) return `${match[1]} port`;
    match = key.match(/^Showing the first (\d+) of (.+)\.$/);
    if (match) return `${match[2]} ağın ilk ${match[1]} tanesi gösteriliyor.`;
    match = key.match(/^(.+) networks\.$/);
    if (match) return `${match[1]} ağ.`;
    match = key.match(/^(.+) addresses: exactly one CIDR block\.$/);
    if (match) return `${match[1]} adres: tam olarak bir CIDR bloğu.`;
    match = key.match(/^(.+) addresses in (\d+) CIDR blocks\.$/);
    if (match) return `${match[2]} CIDR bloğunda ${match[1]} adres.`;
    match = key.match(/^Not a valid IPv6 address: (.+)$/);
    if (match) return `Geçerli bir IPv6 adresi değil: ${match[1]}`;
    match = key.match(/^Not a valid IP address: (.+)$/);
    if (match) return `Geçerli bir IP adresi değil: ${match[1]}`;
    match = key.match(/^Not a valid mask: (.+)$/);
    if (match) return `Geçerli bir maske değil: ${match[1]}`;
    match = key.match(/^The prefix must be between 0 and (\d+)\.$/);
    if (match) return `Ön ek 0 ile ${match[1]} arasında olmalı.`;
    match = key.match(/^Expected “(.+)”\.$/);
    if (match) return `“${match[1]}” bekleniyordu.`;
    match = key.match(/^(\w+)\(\) cannot be compared\.$/);
    if (match) return `${match[1]}() karşılaştırılamaz.`;
    match = key.match(/^(\w+)\(\) must be compared with something\.$/);
    if (match) return `${match[1]}() bir şeyle karşılaştırılmalı.`;
    match = key.match(/^Unknown function: (\w+)\(\)$/);
    if (match) return `Bilinmeyen işlev: ${match[1]}()`;
    match = key.match(/^(\w+)\(\) takes (\d+) argument\(s\)\.$/);
    if (match) return `${match[1]}() ${match[2]} bağımsız değişken alır.`;
    match = key.match(/^(\w+)\(\) needs a query as argument (\d+)\.$/);
    if (match) return `${match[1]}() ${match[2]}. bağımsız değişken olarak bir sorgu ister.`;
    match = key.match(/^(\w+)\(\) needs a single-value query as argument (\d+)\.$/);
    if (match) return `${match[1]}() ${match[2]}. bağımsız değişken olarak tek değerli bir sorgu ister.`;
    match = key.match(/^(\w+) needs a secret of at least (\d+) bytes \(RFC 7518\); this one has (\d+)\.$/);
    if (match) return `${match[1]} en az ${match[2]} baytlık bir gizli anahtar ister (RFC 7518); bu anahtar ${match[3]} bayt.`;
    match = key.match(/^The RSA key has (\d+) bits; use at least 2048\.$/);
    if (match) return `RSA anahtarı ${match[1]} bit; en az 2048 bit kullanın.`;
    match = key.match(/^The key does not fit (\w+): (.+)$/);
    if (match) return `Anahtar ${match[1]} ile uyumlu değil: ${match[2]}`;
    match = key.match(/^Unknown algorithm: (.+)$/);
    if (match) return `Bilinmeyen algoritma: ${match[1]}`;
    match = key.match(/^(Header|Payload) must be a JSON object\.$/);
    if (match) return `${match[1] === 'Header' ? 'Başlık' : 'Yük'} bir JSON nesnesi olmalı.`;
    match = key.match(/^(Başlık|Yük) must be a JSON object\.$/);
    if (match) return `${match[1]} bir JSON nesnesi olmalı.`;
    match = key.match(/^(\d+) lines$/);
    if (match) return `${match[1]} satır`;
    match = key.match(/^(\d+) rows, (\d+) columns$/);
    if (match) return `${match[1]} satır, ${match[2]} sütun`;
    match = key.match(/^Cannot add keys to “(.+)” here: it is already defined\.$/);
    if (match) return `Buradan “${match[1]}” tablosuna anahtar eklenemez: zaten tanımlı.`;
    match = key.match(/^The key “(.*)” is defined twice\.$/);
    if (match) return `“${match[1]}” anahtarı iki kez tanımlanmış.`;
    match = key.match(/^“(.+)” is an array, not a table\.$/);
    if (match) return `“${match[1]}” bir tablo değil, dizi.`;
    match = key.match(/^“(.+)” cannot be extended\.$/);
    if (match) return `“${match[1]}” genişletilemez.`;
    match = key.match(/^“(.+)” is already defined and is not an array of tables\.$/);
    if (match) return `“${match[1]}” zaten tanımlı ve bir tablo dizisi değil.`;
    match = key.match(/^The table “(.+)” is defined twice\.$/);
    if (match) return `“${match[1]}” tablosu iki kez tanımlanmış.`;
    match = key.match(/^TOML has no null \(at (.+)\)\.$/);
    if (match) return `TOML’da null yoktur (${match[1] === 'the top' ? 'en üstte' : match[1]}).`;
    match = key.match(/^“(.+)” is not a valid variable name\.$/);
    if (match) return `“${match[1]}” geçerli bir değişken adı değil.`;
    match = key.match(/^“(.+)” works with dotenv but not in a shell: use letters, digits and _ and do not start with a digit\.$/);
    if (match) return `“${match[1]}” dotenv’de çalışır ama kabukta çalışmaz: harf, rakam ve _ kullanın, rakamla başlamayın.`;
    match = key.match(/^“(.+)” is not in upper case, as environment variables usually are\.$/);
    if (match) return `“${match[1]}” ortam değişkenlerinde olağan olduğu gibi büyük harfle yazılmamış.`;
    match = key.match(/^Text after the closing quote is ignored: (.+)$/);
    if (match) return `Kapanış tırnağından sonraki metin yok sayılır: ${match[1]}`;
    match = key.match(/^A value that starts with “#” is read as a comment, so (.+) is empty\. Quote it: (.+)$/);
    if (match) return `“#” ile başlayan değer yorum olarak okunur, bu yüzden ${match[1]} boş. Tırnak içine alın: ${match[2]}`;
    match = key.match(/^(.+) was already set on line (\d+); most loaders use this later value\.$/);
    if (match) return `${match[1]} ${match[2]}. satırda zaten tanımlanmıştı; çoğu yükleyici bu sonraki değeri kullanır.`;
    match = key.match(/^(.+) refers to (.+), which is not set in this file\.$/);
    if (match) return `${match[1]}, bu dosyada tanımlı olmayan ${match[2]} değişkenine başvuruyor.`;
    match = key.match(/^(.+) is in the example file but not set here\.$/);
    if (match) return `${match[1]} örnek dosyada var ama burada tanımlı değil.`;
    match = key.match(/^(.+) is set here but not in the example file\.$/);
    if (match) return `${match[1]} burada tanımlı ama örnek dosyada yok.`;
    match = key.match(/^(\S+) is empty\.$/);
    if (match) return `${match[1]} boş.`;
    match = key.match(/^(\d+) variables?, no problems found\.$/);
    if (match) return `${match[1]} değişken, sorun bulunmadı.`;
    match = key.match(/^(\d+) variables?: (\d+) errors?, (\d+) warnings?\.$/);
    if (match) return `${match[1]} değişken: ${match[2]} hata, ${match[3]} uyarı.`;
    match = key.match(/^“(.+)” is not a valid area name\.$/);
    if (match) return `“${match[1]}” geçerli bir alan adı değil.`;
    match = key.match(/^The area “(.+)” is not a rectangle\.$/);
    if (match) return `“${match[1]}” alanı dikdörtgen değil.`;
    match = key.match(/^“(.+)” is not a valid column template\.$/);
    if (match) return `“${match[1]}” geçerli bir sütun şablonu değil.`;
    match = key.match(/^“(.+)” is not a valid row template\.$/);
    if (match) return `“${match[1]}” geçerli bir satır şablonu değil.`;
    match = key.match(/^Saved (.+): (.+) \((\d+)% of the original\)\.$/);
    if (match) return `${match[1]} kaydedildi: ${match[2]} (orijinalin %${match[3]}’i).`;
    match = key.match(/^“(.+)” is not a page or a range like 2-5\.$/);
    if (match) return `“${match[1]}” bir sayfa ya da 2-5 gibi bir aralık değil.`;
    match = key.match(/^Pages (.+) are outside 1-(\d+)\.$/);
    if (match) return `${match[1]} sayfaları 1-${match[2]} aralığının dışında.`;
    match = key.match(/^(\d+) pages from (\d+) files\.$/);
    if (match) return `${match[2]} dosyadan ${match[1]} sayfa.`;
    match = key.match(/^Saved (.+\.(?:pdf|zip)): (.+)\.$/);
    if (match) return `${match[1]} kaydedildi: ${match[2]}.`;
    match = key.match(/^Saved (\d+) PDF files\.$/);
    if (match) return `${match[1]} PDF dosyası kaydedildi.`;
    match = key.match(/^(\d+) selected · (\d+) of (\d+) pages kept$/);
    if (match) return `${match[1]} seçili · ${match[3]} sayfadan ${match[2]} tanesi kalıyor`;
    match = key.match(/^This browser cannot draw images this large, so the image is worked on at (\d+) × (\d+) px\.$/);
    if (match) return `Bu tarayıcı bu kadar büyük görselleri çizemiyor; görsel ${match[1]} × ${match[2]} px boyutunda işleniyor.`;
    match = key.match(/^This browser cannot draw an image that large\. Try (\d+) × (\d+) px or smaller\.$/);
    if (match) return `Bu tarayıcı o kadar büyük bir görsel çizemiyor. ${match[1]} × ${match[2]} px ya da daha küçüğünü deneyin.`;
    match = key.match(/^(.+) is left out: a shell variable name cannot have that form\.$/);
    if (match) return `${match[1]} dışarıda bırakıldı: kabuk değişken adı bu biçimde olamaz.`;
    match = key.match(/^(.+) is left out: --env-file cannot hold values with line breaks\.$/);
    if (match) return `${match[1]} dışarıda bırakıldı: --env-file satır sonu içeren değerleri tutamaz.`;
    match = key.match(/^(.+) is left out: Kubernetes keys use letters, digits, -, _ and \. only\.$/);
    if (match) return `${match[1]} dışarıda bırakıldı: Kubernetes anahtarları yalnızca harf, rakam, -, _ ve . içerebilir.`;
    match = key.match(/^(\d+) entries → (\d+) blocks$/);
    if (match) return `${match[1]} kayıt → ${match[2]} blok`;
    match = key.match(/^(\d+) images, one page each\.$/);
    if (match) return `${match[1]} görsel, her biri bir sayfa.`;
    match = key.match(/^Drawing page (\d+) of (\d+)…$/);
    if (match) return `${match[2]} sayfanın ${match[1]}. sayfası çiziliyor…`;
    match = key.match(/^(\d+) images, (.+) in all\.$/);
    if (match) return `${match[1]} görsel, toplam ${match[2]}.`;
    match = key.match(/^Line (\d+): write a name and a number of hosts, such as “Office 120”\.$/);
    if (match) return `${match[1]}. satır: “Ofis 120” gibi bir ad ve host sayısı yazın.`;
    match = key.match(/^(.+) \((\d+) hosts\) does not fit: (.+) has no room left for a \/(\d+)\.$/);
    if (match) return `${match[1]} (${match[2]} host) sığmıyor: ${match[3]} içinde bir /${match[4]} için yer kalmadı.`;
    match = key.match(/^(.+) of (.+) addresses used\.$/);
    if (match) return `${match[2]} adresten ${match[1]} tanesi kullanıldı.`;
    match = key.match(/^(\d+) types$/);
    if (match) return `${match[1]} tip`;
    match = key.match(/^(\d+) services$/);
    if (match) return `${match[1]} servis`;
    match = key.match(/^Line (\d+), column (\d+): (.+)$/);
    if (match) return `Satır ${match[1]}, sütun ${match[2]}: ${t(match[3])}`;
    match = key.match(/^(.+) copied!$/);
    if (match && match[1] !== 'Image') return `${t(match[1])} kopyalandı!`;
    match = key.match(/^(-{1,2}[\w-]+) needs a value\.$/);
    if (match) return `${match[1]} bir değer ister.`;
    match = key.match(/^Unknown option (-{1,2}[\w-]+)\.$/);
    if (match) return `Bilinmeyen seçenek: ${match[1]}.`;
    match = key.match(/^--ulimit (.+) needs name=soft\[:hard\]\.$/);
    if (match) return `--ulimit ${match[1]} ad=yumuşak[:sert] biçiminde olmalı.`;
    match = key.match(/^--mount (.+) has no target\.$/);
    if (match) return `--mount ${match[1]} bir hedef (target) belirtmiyor.`;
    match = key.match(/^-v (.+) makes an anonymous volume; Compose keeps it as is\.$/);
    if (match) return `-v ${match[1]} adsız bir birim oluşturur; Compose onu olduğu gibi korur.`;
    match = key.match(/^(--[\w-]+) has no Compose key and was left out\.$/);
    if (match) return `${match[1]} seçeneğinin Compose karşılığı yok ve eklenmedi.`;
    match = key.match(/^(\d+) lines that are not docker run were skipped\.$/);
    if (match) return `docker run olmayan ${match[1]} satır atlandı.`;
    match = key.match(/^(.+): docker run can set aliases and addresses on the first network only\.$/);
    if (match) return `${match[1]}: docker run takma adları ve adresleri yalnızca ilk ağda ayarlayabilir.`;
    match = key.match(/^(.+): docker run joins one network at a time before Docker 25; with an older engine, run docker network connect for the others\.$/);
    if (match) return `${match[1]}: Docker 25’ten önce docker run tek bir ağa katılır; eski bir sürümde diğerleri için docker network connect çalıştırın.`;
    match = key.match(/^(.+): stop_grace_period (.+) needs whole seconds for --stop-timeout\.$/);
    if (match) return `${match[1]}: --stop-timeout için stop_grace_period ${match[2]} tam saniye olmalı.`;
    match = key.match(/^(.+): --entrypoint takes one program; its arguments were moved before the command\.$/);
    if (match) return `${match[1]}: --entrypoint tek bir program alır; argümanları komutun önüne taşındı.`;
    match = key.match(/^(.+): build the image first \((.+)\)\.$/);
    if (match) return `${match[1]}: önce imajı derleyin (${match[2]}).`;
    match = key.match(/^(.+): has no image\.$/);
    if (match) return `${match[1]}: imaj belirtilmemiş.`;
    match = key.match(/^(.+): (\w+) has no docker run option and was left out\.$/);
    if (match) return `${match[1]}: ${match[2]} için docker run seçeneği yok ve eklenmedi.`;
    match = key.match(/^(.+): docker run does not wait for (.+) \((\w+)\); start it when (.+) is ready\.$/);
    if (match) return `${match[1]}: docker run, ${match[2]} için beklemez (${match[3]}); ${match[4]} hazır olunca başlatın.`;
    match = key.match(/^(.+): deploy settings other than resources were left out\.$/);
    if (match) return `${match[1]}: resources dışındaki deploy ayarları eklenmedi.`;
    match = key.match(/^(\d+) of (\d+) versions match; the highest is (.+)\.$/);
    if (match) return `${match[2]} sürümden ${match[1]} tanesi uyuyor; en yükseği ${match[3]}.`;
    match = key.match(/^None of the (\d+) versions match\.$/);
    if (match) return `${match[1]} sürümün hiçbiri uymuyor.`;
    match = key.match(/^(.+) is not a valid version\.$/);
    if (match) return `${match[1]} geçerli bir sürüm değil.`;
    match = key.match(/^The (major|minor|patch) numbers differ: (\d+) and (\d+)\.$/);
    if (match) return `${match[1]} numaraları farklı: ${match[2]} ve ${match[3]}.`;
    match = key.match(/^Pre-release identifier (\d+) differs: (\d+) and (\d+) compare as numbers\.$/);
    if (match) return `${match[1]}. ön sürüm tanımlayıcısı farklı: ${match[2]} ve ${match[3]} sayı olarak karşılaştırılır.`;
    match = key.match(/^Pre-release identifier (\d+) differs: a number comes before text\.$/);
    if (match) return `${match[1]}. ön sürüm tanımlayıcısı farklı: sayı, metinden önce gelir.`;
    match = key.match(/^Pre-release identifier (\d+) differs: “(.*)” and “(.*)” compare as text \(ASCII order\)\.$/);
    if (match) return `${match[1]}. ön sürüm tanımlayıcısı farklı: “${match[2]}” ve “${match[3]}” metin olarak (ASCII sırasıyla) karşılaştırılır.`;
    match = key.match(/^“(.*)” is not a version\.$/);
    if (match) return `“${match[1]}” bir sürüm değil.`;
    match = key.match(/^“(.*)” has a pre-release but not a full version\.$/);
    if (match) return `“${match[1]}” bir ön sürüm içeriyor ama tam bir sürüm değil.`;
    match = key.match(/^Option (-[^\s-]) is not known and was left out\.$/);
    if (match) return `${match[1]} seçeneği bilinmiyor ve dışarıda bırakıldı.`;
    match = key.match(/^Option (--?\S+) was left out\.$/);
    if (match) return `${match[1]} seçeneği dışarıda bırakıldı.`;
    match = key.match(/^Cookies read from the file (.+) were left out\.$/);
    if (match) return `${match[1]} dosyasından okunan çerezler dışarıda bırakıldı.`;
    match = key.match(/^(\S+) (.*): a form field needs name=value\.$/);
    if (match) return `${match[1]} ${match[2]}: bir form alanı ad=değer biçiminde olmalı.`;
    match = key.match(/^The form field (.+) takes the contents of (.+); the code sends it as a file\.$/);
    if (match) return `${match[1]} form alanı ${match[2]} dosyasının içeriğini alır; kod onu dosya olarak gönderir.`;
    match = key.match(/^Go's CreateFormFile sends (.+) as application\/octet-stream, not (.+)\.$/);
    if (match) return `Go'nun CreateFormFile işlevi ${match[1]} alanını ${match[2]} olarak değil, application/octet-stream olarak gönderir.`;
    match = key.match(/^\\(\w) needs (\d+) hex digits in (.+)\.$/);
    if (match) return `${match[3]} içinde \\${match[1]} ${match[2]} onaltılık basamak ister.`;
    match = key.match(/^\\(.+) is not a valid escape in (.+)\.$/);
    if (match) return `\\${match[1]}, ${match[2]} içinde geçerli bir kaçış değil.`;
    match = key.match(/^\\(.) is a pattern, not an escaped character\.$/);
    if (match) return `\\${match[1]} bir kalıptır, kaçışlanmış bir karakter değil.`;
    match = key.match(/^(.+) is beyond the last Unicode code point\.$/);
    if (match) return `${match[1]} son Unicode kod noktasının ötesinde.`;
    match = key.match(/^(\d+) characters escaped$/);
    if (match) return `${match[1]} karakter kaçışlandı`;
    match = key.match(/^(\d+) escapes decoded$/);
    if (match) return `${match[1]} kaçış çözüldü`;
    match = key.match(/^(\d+) templates$/);
    if (match) return `${match[1]} şablon`;
    match = key.match(/^(\d+) patterns$/);
    if (match) return `${match[1]} kalıp`;
    match = key.match(/^(\d+) repeated patterns left out$/);
    if (match) return `Tekrar eden ${match[1]} kalıp çıkarıldı`;
    match = key.match(/^(\d+) modules, (\d+) × (\d+) px$/);
    if (match) return `${match[1]} modül, ${match[2]} × ${match[3]} piksel`;
    match = key.match(/^(EAN-13|UPC-A|EAN-8) holds digits only\.$/);
    if (match) return `${match[1]} yalnızca rakam içerir.`;
    match = key.match(/^(EAN-13|UPC-A|EAN-8) needs (\d+) digits, or (\d+) with the check digit\.$/);
    if (match) return `${match[1]} ${match[2]} rakam ister, kontrol hanesiyle ${match[3]}.`;
    match = key.match(/^The check digit should be (\d), not (\d)\.$/);
    if (match) return `Kontrol hanesi ${match[2]} değil, ${match[1]} olmalı.`;
    match = key.match(/^Code 128 holds ASCII characters only; (.+) is not one\.$/);
    if (match) return `Code 128 yalnızca ASCII karakterleri içerir; ${match[1]} bunlardan biri değil.`;
    match = key.match(/^Code 39 cannot hold “(.+)”; it has 0 to 9, A to Z, space and - \. \$ \/ \+ %\.$/);
    if (match) return `Code 39 “${match[1]}” karakterini içeremez; 0'dan 9'a, A'dan Z'ye, boşluk ve - . $ / + % içerir.`;
    match = key.match(/^The check digit (\d) was added\.$/);
    if (match) return `${match[1]} kontrol hanesi eklendi.`;
    match = key.match(/^The check character (.) was added\.$/);
    if (match) return `${match[1]} kontrol karakteri eklendi.`;
    match = key.match(/^Same as the CSS keyword (.+)$/);
    if (match) return `CSS anahtar sözcüğü ${match[1]} ile aynı`;
    match = key.match(/^Preset: (.+)$/);
    if (match) return `Hazır eğri: ${match[1]}`;
    match = key.match(/^Read (\d+) rows? and (\d+) columns? from (.+)\.$/);
    if (match) return `${match[1]} satır ve ${match[2]} sütun okundu: ${t(match[3])}.`;
    match = key.match(/^Remove column (\d+)$/);
    if (match) return `${match[1]}. sütunu kaldır`;
    match = key.match(/^Remove row (\d+)$/);
    if (match) return `${match[1]}. satırı kaldır`;
    match = key.match(/^Column (\d+) alignment$/);
    if (match) return `${match[1]}. sütunun hizası`;
    match = key.match(/^Header, column (\d+)$/);
    if (match) return `Başlık, ${match[1]}. sütun`;
    match = key.match(/^Row (\d+), column (\d+)$/);
    if (match) return `${match[1]}. satır, ${match[2]}. sütun`;
    match = key.match(/^Image, (\d+) × (\d+) pixels\.$/);
    if (match) return `Görsel, ${match[1]} × ${match[2]} piksel.`;
    match = key.match(/^Picked (#[0-9a-f]{6,8})$/);
    if (match) return `Seçildi: ${match[1]}`;
    match = key.match(/^Copy (#[0-9a-f]{6,8})$/);
    if (match) return `${match[1]} değerini kopyala`;
    match = key.match(/^(\d+) differences? found$/);
    if (match) return `${match[1]} fark bulundu`;
    match = key.match(/^Copy UUID ([0-9a-f-]{36})$/i);
    if (match) return `UUID'yi kopyala: ${match[1]}`;
    match = key.match(/^Download photo (\d+)$/);
    if (match) return `${match[1]}. fotoğrafı indir`;
    match = key.match(/^Recorded (.+) s, peak (.+)$/);
    if (match) return `${match[1]} sn kaydedildi, tepe ${match[2]}`;
    match = key.match(/^Button (\d+)$/);
    if (match) return `Buton ${match[1]}`;
    match = key.match(/^Axis (\d+)$/);
    if (match) return `Eksen ${match[1]}`;
    match = key.match(/^(\d+) match(?:es)?$/);
    if (match) return `${match[1]} eşleşme`;
    match = key.match(/^Group (\d+)$/);
    if (match) return `Grup ${match[1]}`;
    match = key.match(/^… (\d+) more characters not shown$/);
    if (match) return `… ${match[1]} karakter daha gösterilmiyor`;
    match = key.match(/^(\d+) blank line\(s\) removed$/);
    if (match) return `${match[1]} boş satır kaldırıldı`;
    match = key.match(/^(\d+) duplicate\(s\) removed\. (\d+) unique line\(s\) kept\.$/);
    if (match) return `${match[1]} yinelenen satır kaldırıldı. ${match[2]} benzersiz satır korundu.`;
    match = key.match(/^Before: (.+) → After: (.+) · Saved: (-?[\d.]+)%$/);
    if (match) return `Önce: ${match[1]} → Sonra: ${match[2]} · Kazanç: ${turkishPercent(match[3])}`;
    match = key.match(/^(.+) → (.+) · saved (.+) \((-?[\d.]+)%\)$/);
    if (match) return `${match[1]} → ${match[2]} · ${match[3]} tasarruf (${turkishPercent(match[4])})`;
    match = key.match(/^(\d+) (years?|months?|days?|hours?|minutes?|seconds?) ago$/);
    if (match) return `${match[1]} ${t(match[2])} önce`;
    match = key.match(/^in (\d+) (years?|months?|days?|hours?|minutes?|seconds?)$/);
    if (match) return `${match[1]} ${t(match[2])} sonra`;
    match = key.match(/^Sorted (\d+) lines$/);
    if (match) return `${match[1]} satır sıralandı`;
    match = key.match(/^(\d+) duplicate\(s\) removed$/);
    if (match) return `${match[1]} yinelenen kayıt kaldırıldı`;
    match = key.match(/^(©\s*\d{4}(?:-\d{4})?\s+Toolkit\.\s*)No data leaves your device\.$/);
    if (match) return `${match[1]}Verileriniz cihazınızdan ayrılmaz.`;
    match = key.match(/^(\d+) tools for encoding, security, JSON, text, the web, images and PDFs\. Everything runs locally in your browser\.$/);
    if (match) return `${match[1]} araç: kodlama, güvenlik, JSON, metin, web, görseller ve PDF. Hepsi tarayıcınızda, yerel olarak çalışır.`;
    match = key.match(/^(\d+) tools · HTML · CSS · Vanilla JS · Web Crypto API$/);
    if (match) return `${match[1]} araç · HTML · CSS · Vanilla JS · Web Crypto API`;
    match = key.match(/^(\d+) day(s)? • ([\d.]+) weeks • (\d+) whole average months$/);
    if (match) return `${match[1]} gün • ${match[3]} hafta • ${match[4]} tam ortalama ay`;
    match = key.match(/^Fields: minute=(.+), hour=(.+), day=(.+), month=(.+), weekday=(.+)\.$/);
    if (match) return `Alanlar: dakika=${match[1]}, saat=${match[2]}, gün=${match[3]}, ay=${match[4]}, hafta günü=${match[5]}.`;
    match = key.match(/^Contrast ratio: ([\d.]+):1\nNormal text AA: (Pass|Fail) • AAA: (Pass|Fail)\nLarge text AA: (Pass|Fail) • AAA: (Pass|Fail)$/);
    if (match) return `Kontrast oranı: ${match[1]}:1\nNormal metin AA: ${t(match[2])} • AAA: ${t(match[3])}\nBüyük metin AA: ${t(match[4])} • AAA: ${t(match[5])}`;
    match = key.match(/^Failed to generate QR for: (.+)$/);
    if (match) return `QR kodu oluşturulamadı: ${match[1]}`;
    match = key.match(/^Failed to generate QR: (.+)$/);
    if (match) return `QR kodu oluşturulamadı: ${match[1]}`;
    match = key.match(/^Error computing (.+): (.+)$/);
    if (match) return `${match[1]} hesaplanırken hata oluştu: ${match[2]}`;
    const prefixes = [
      ['Decode error: ', 'Kod çözme hatası: '],
      ['Encode error: ', 'Kodlama hatası: '],
      ['Error: ', 'Hata: '],
      ['Parse error: ', 'Ayrıştırma hatası: '],
      ['Invalid JSON: ', 'Geçersiz JSON: '],
      ['Invalid regex: ', 'Geçersiz düzenli ifade: '],
      ['Invalid percent-encoded string: ', 'Geçersiz yüzde kodlu dizge: '],
      ['XML parse error: ', 'XML ayrıştırma hatası: '],
      ['JSON A is invalid: ', 'JSON A geçersiz: '],
      ['JSON B is invalid: ', 'JSON B geçersiz: '],
      ['Hashing failed: ', 'Hash oluşturulamadı: '],
      ['Encoding failed: ', 'Kodlama başarısız oldu: ']
    ];
    const prefix = prefixes.find(([source]) => key.startsWith(source));
    if (prefix) return `${prefix[1]}${key.slice(prefix[0].length)}`;
    if (key.includes(', ')) {
      const parts = key.split(', ');
      const translated = parts.map((part) => t(part));
      if (translated.some((part, index) => part !== parts[index])) return translated.join(', ');
    }
    if (key.includes(' · ')) {
      const parts = key.split(' · ');
      const translated = parts.map((part) => t(part));
      if (translated.some((part, index) => part !== parts[index])) return translated.join(' · ');
    }
    return key;
  }
  // TRANSLATE-PATTERN:END

  /* Keys translatePattern looks up through t(); every /tr/ page pack keeps them. */
  const patternKeys = Object.freeze([
    'year', 'years', 'month', 'months', 'day', 'days', 'hour', 'hours',
    'minute', 'minutes', 'second', 'seconds', 'Pass', 'Fail'
  ]);

  window.TOOLKIT_I18N_TR = Object.freeze({ strings, translatePattern, patternKeys });
}());
