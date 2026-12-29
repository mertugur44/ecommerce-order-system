# Mimari kararlar

## 1. aşama · Ürün servisi

| Karar | Gerekçe | Düşünülen alternatif |
| --- | --- | --- |
| NestJS ve MongoDB sürücüsüyle ürün, çeşit ve sıralı görsel kimliklerini tek belgede tutmak | Kategoriye göre değişen alanlar ve çeşitler tek okumada gelir. Ürün düzenleme tek belgeye yazılır. Stok Sipariş servisinin sorumluluğundadır. | Ayrı çeşit koleksiyonu ek sorgu ve tutarlılık yönetimi gerektirirdi. |
| SKU'yu büyük harfe dönüştürmek, belge içini doğrulamak ve benzersiz çok anahtarlı indeks kullanmak | MongoDB aynı belgedeki tekrarları kabul eder. Uygulama bunları reddeder, indeks farklı ürünler arasındaki eşzamanlı çakışmaları engeller. | Önce SKU arayıp sonra yazmak yarış koşulu yaratır. |
| Kategoriye göre katı doğrulama ve tam sayı kuruş fiyatı | Yanlış kategori alanları, stok alanları ve kesirli ödemeler kayıt öncesinde reddedilir. | Serbest biçimli özellikler ve ondalıklı fiyatlar doğrulama ve yuvarlama hatalarına açık olurdu. |
| Yerel Bearer anahtarı ve yalnızca loopback üzerinden erişim | BFF kurulana kadar yönetim uçlarını korur. Anahtar eksikse erişim kapanır. | Yönetim uçlarını yalnızca testlerde açmak yerel katalog yönetimini engellerdi. |
| Görselleri rastgele kimlikle yerel diskte WebP olarak saklamak | Sharp içerik kontrolü, yeniden kodlama ve küçük görsel üretimi sağlar. Dosya işlemleri tek sınıfta, ürün ilişkisi MongoDB'de tutulur. S3 geçişi için bu sınır yeterlidir. | Dosyaları ürün belgesinde tutmak liste okumalarını büyütürdü. |
| Görsel sırasını mevcut diziyi karşılaştırarak güncellemek | Eşzamanlı silme veya ekleme eski bir sıralamayla ezilmez. Yükleme sınırı aynı MongoDB yazımında denetlenir. | Koşulsuz dizi değişimi kayıp güncelleme yaratabilir. |
| Açık komutla örnek veri yüklemek | Sabit ürün kimlikleri tekrar çalıştırmada yönetici değişikliklerini korur. | Her açılışta örnekleri yeniden yazmak düzenlemeleri geri alabilirdi. |
| Testcontainers ile ayrı MongoDB çalıştırmak | HTTP, indeks ve kalıcılık davranışı gerçek veritabanında sınanır. | Sahte koleksiyon benzersizlik ve eşzamanlı yazım davranışını güvenilir biçimde yansıtmaz. |

MongoDB ve disk ayrı kaynaklardır. Yüklemede dosya önce yazılır. Silmede önce ürün bağlantısı kaldırılır. Kesinti sırasında bağlantısız dosya kalabilir. Görsel okuma her istekte ürün bağlantısını ve herkese açık uçlarda yayın durumunu kontrol eder.

## 2. aşama · Sipariş ve stok

| Karar | Gerekçe | Düşünülen alternatif |
| --- | --- | --- |
| Sipariş servisi yalnızca kendi PostgreSQL veritabanını kullanır. Ürün kimliği ve SKU ile yayınlanmış ürün detayını HTTP üzerinden iki saniyede doğrular. | Ürün servisi fiyatın kaynağıdır. Aynı ürünün çeşitleri tek çağrıyla fiyatlanır. Veritabanı işlemi ağ beklemesi başlamadan önce açılmaz. | MongoDB'ye doğrudan erişim servis sınırını ihlal ederdi. İstemciden fiyat almak tutarı değiştirilebilir kılardı. |
| Stok, sipariş, satırlar ve tekrar anahtarı tek işlemde kaydedilir. SKU sırası sabittir. | Koşullu güncelleme yeterli stok varsa düşer. Satırların sabit sırada kilitlenmesi çok ürünlü siparişlerde kilitlenme riskini azaltır. | Önce stok okumak yarış koşulu yaratır. Ayrı işlemler kısmi rezervasyon bırakabilir. |
| Anahtar ve normalleştirilmiş istek özeti siparişle saklanır. Benzersiz indeks ilk başarılı yazımı seçer. | Yeniden başlatma veya fiyat değişiminden sonra tekrar isteği kayıtlı sonucu alır. Farklı içerik 409 döndürür. | Bellekte tutulan anahtarlar yeniden başlatmada kaybolur ve farklı servis örnekleri arasında paylaşılmaz. |
| Fiyat ve toplam tam sayı kuruş olarak saklanır. PostgreSQL sipariş satırlarını değişiklik ve silmeye karşı korur. | Katalogdaki fiyat değişiklikleri geçmiş siparişleri etkilemez. | Güncel fiyatı her okumada yeniden hesaplamak sipariş tutarını değiştirebilirdi. |
| Başlangıç ve geçiş kuralları PostgreSQL tetikleyicisiyle denetlenir. Durum değiştirme HTTP ucu yoktur. | Geçersiz geçişler doğrudan veritabanı yazımında da reddedilir. | İstemcinin durum göndermesi ödeme doğrulamasını atlatabilirdi. |
| Stok yönetimi, mevcut yerel Bearer korumasıyla imzalı adet değişimi uygular. | Eşzamanlı düzeltmeler birbirini ezmez. Sıfırın altına düşen veya üst sınırı aşan güncellemeler reddedilir. | Mutlak stok değerini yazmak eşzamanlı rezervasyonları kaybettirebilir. |

Sipariş kimliği, oluşturulma zamanı ve takip kimliği ileride olay kaydına bağlanabilir. Siparişin yazıldığı işlem, Outbox kaydının da ekleneceği yerdir. Bu aşamada rezervasyonlar ödeme beklerken kalıcıdır.

## 3. aşama · Kafka ve sahte ödeme

| Karar | Gerekçe | Düşünülen alternatif |
| --- | --- | --- |
| Her servis kendi PostgreSQL veritabanında iş kaydıyla birlikte outbox satırı ekler. Yayıncı en eski bekleyen satırı kilitler ve Kafka onayından sonra yayımlandı olarak işaretler. | Kesinti sonrası bekleyen kayıt yeniden denenir. Aynı siparişin olay sırası korunur. | İşlem tamamlandıktan sonra doğrudan yayın yapmak aradaki çökmede olay kaybına yol açardı. |
| Kafka anahtarı sipariş kimliğidir. Tüketici olay kimliğini iş değişikliğiyle aynı işlemde kaydeder ve sonra konumu onaylar. | Yayın onayı ile veritabanı kaydı arasında kesinti olduğunda aynı olay yeniden gelebilir. Benzersiz olay kimliği ve durum kontrolleri tekrarın etkisini sınırlar. | Otomatik konum onayı, kayıt başarısız olsa bile mesajı atlayabilirdi. |
| Geçersiz olay ve kalıcı iş kuralı reddi hata konusuna yazılır. Geçici veya beklenmeyen hatada üç denemeden sonra tüketici onaylı konumdan yeniden bağlanır. | İade olayı veritabanı düzelince tekrar işlenir. Hata konusu yazımı başarısızsa kaynak konumu ilerlemez. Süren bir hata diğer mesajları geciktirebilir. | Tüm hataları üç denemede hata konusuna taşımak geçici kesintide elle geri yükleme gerektirirdi. |
| Ödeme süresi siparişin kalıcı oluşturulma zamanından hesaplanır. Periyodik tarama ve ödeme tüketicisi satır kilidi altında aynı süreyi kontrol eder. | Yeniden başlatma süreyi sıfırlamaz. Eşzamanlı iptal ve ödeme stok iadesini iki kez çalıştıramaz. | Bellekte sipariş başına zamanlayıcı süreç kapanınca kaybolurdu. |
| İptal edilen siparişin geç ödemesi iade edilir ve sipariş IPTAL kalır. Normal iade yalnız onaylı siparişte başlatılır. | İptalde açılan stok ikinci kez eklenmez. Normal iadede stok ancak PaymentRefunded geldiğinde açılır. | İptalden sonra siparişi onaylamak veya yeniden stok eklemek tutarsızlık yaratırdı. |
| Ödeme sağlayıcısı bir arayüz üzerinden bağlanır. Yerel yönetici sahte sonucun başarılı veya başarısız olmasını seçer. | Ağ veya kart verisi olmadan kararlı testler yapılabilir. İptal bilgisi ödeme kaydında saklanır. | Rastgele sonuçlar tekrarlanabilir hata testlerini zorlaştırırdı. |

Yerelde Apache Kafka tek düğümde çalışır. TypeScript istemcisi olarak yerel ikili bağımlılık gerektirmeyen @platformatic/kafka kullanılır. Sipariş ve ödeme servisleri birbirlerinin veritabanına bağlanmaz. Stok iadesi yönetici stok eklemesinden sonra da yapılabilsin diye stok sütunu bigint olarak genişletildi.

Süre kontrolü satır kilidi alındıktan sonra yapılır. PostgreSQL, aynı sorguda kilit beklerken daha önce hesaplanan süreyi kullanabilir. Kilitli satır önce ayrı bir ara sonuçta alınır. Böylece bekleme sırasında 15 dakikayı aşan ödeme iptal ve iade akışına girer.

## Kapsam dışı dış ödeme sağlayıcısının işlem riski

Sahte sağlayıcının işlem içinde çağrılması yerel testlerde güvenlidir. Gerçek sağlayıcı tahsilatı veya iadeyi tamamladıktan sonra ağ yanıtı kaybolabilir ya da PostgreSQL işlemi geri alınabilir. Veritabanı geri alması dış işlemi geri almaz. Aynı çağrıyı yeniden göndermek ikinci bir tahsilat veya iade yaratabilir. Ağ beklerken satır kilidini tutmak da diğer işlemleri geciktirir.

Gerçek entegrasyon öncesinde tahsilat ve iade için ayrı, kalıcı işlem kimlikleriyle niyet kaydı oluşturulmalı. Sağlayıcı çağrısı veritabanı işlemi dışında yapılmalı. Sağlayıcının desteklediği tekrar önleme mekanizması doğrulanmalı ve varsa aynı işlem anahtarı kullanılmalı. Belirsiz sonuçta yeniden denemeden önce sağlayıcıdan işlem durumu sorgulanmalı. Sonuç doğrulanamıyorsa işlem mutabakat için bekletilmeli. Doğrulanmış sonuç ve ilgili outbox olayı tek yerel işlemde kaydedilmeli. Sağlayıcı başarısından hemen sonra süreç kesintisi ve yanıt kaybı ayrı kabul testleri olmalı.

## 4. aşama · BFF ve vitrin

| Karar | Gerekçe | Düşünülen alternatif |
| --- | --- | --- |
| Vite çıktısını NestJS BFF üzerinden aynı kökende sunmak | Tarayıcı tek adrese bağlanır. İç servis portları ve servis anahtarı tarayıcıya açılmaz. | Ayrı web sunucusu ek yönlendirme ve köken ayarı gerektirirdi. |
| Ürün detayına toplu stok sorgusu eklemek | Tek yanıtta her SKU için stok gelir. Kesintide bilinmeyen stok null, gerçekten boş stok sıfırdır. | SKU başına ayrı istek, varyant sayısıyla birlikte çağrı sayısını artırırdı. |
| Sipariş ve e-posta eşleşmesini Sipariş servisinde kontrol etmek | Takip ve sahte ödeme yalnız doğrulanan sipariş için çalışır. BFF bu kontrolün ardından ödeme durumunu birleştirir. | E-postayı URL'de göndermek günlüklerde ve geçmişte kişisel veri bırakabilirdi. |
| Ayrı yönetici parolası ve sekiz saatlik sunucu oturumu | HttpOnly çerezi tarayıcı kodundan okunamaz. Çıkışta oturum iptal edilir. | Servis anahtarının tarayıcıda tutulması doğrudan yönetim yetkisi verirdi. |
| Sepeti tarayıcı belleğinde tutmak ve stok bilgisini yeniden okumak | Fiyat ve son stok kontrolü Sipariş servisindedir. Hem misafir hem oturumlu müşteri için aynı doğrulama yolu çalışır. | Kalıcı tarayıcı deposu paylaşılan cihazlarda eski sepet verisi bırakırdı. |
| Müşteri hesaplarını ve kalıcı oturumları Sipariş servisinin PostgreSQL veritabanında tutmak | Yeni servis ve ek bağımlılık açmadan `orders.customer_id` yabancı anahtarıyla sıkı sipariş sahipliği sağlanır. Parolalar `scrypt`, oturum anahtarları SHA-256 özetiyle saklanır. | Ayrı kimlik servisi kurmak bu ölçekte operasyon yükünü ve servisler arası ek ağ çağrılarını artırırdı. |
| Müşteri (`doku_customer`) ve yönetici (`doku_admin`) çerezlerini ayırmak | İki rol arasında yetki karışıklığı engellenir. Müşteri çerezi yeniden başlatmada korunur ve çıkışta veritabanından iptal edilir. | Tek çerez veya rol alanı kullanmak yol kapsamı ve oturum ayrımını zayıflatırdı. |
| Açık çıkışta iptal onayından sonra çerezi silmek ve kimlik değişiminde ödeme sorgusunu temizlemek | Kesintide aynı çerezle tekrar denenebilir. Geri tuşu önceki müşterinin makbuzunu açmaz. | Çerezi hemen silmek geçerli sunucu oturumunu iptal etme yolunu kaybettirirdi. |
| Parola özetini oturum ekleme işleminde satır kilidiyle yeniden doğrulamak | Parola değişimi önce tamamlanırsa eski giriş reddedilir. Giriş önce tamamlanırsa değişiklik diğer oturumları siler. | scrypt boyunca kilit tutmak veritabanı bağlantısını ve müşteri satırını daha uzun süre meşgul ederdi. |
| Geçmiş misafir siparişlerini e-posta eşleşmesiyle otomatik bağlamamak | Doğrulanmamış e-posta adresiyle hesap açan bir kişinin başka birine ait eski misafir siparişlerini görmesi engellenir. Eski misafir siparişleri yalnızca sipariş numarası ve e-posta ile sorgulanır. | Kayıt sırasında `email` üzerinden otomatik güncelleme hesap devralma riski oluştururdu. |
| Kayıt ve parola değişikliğinde en az 12 karakterli karmaşık parola zorunluluğu | Hem tarayıcıda canlı geri bildirim hem BFF/Sipariş servisinde zorunlu doğrulama uygulanır; mevcut giriş akışı eski hesaplarla geriye dönük uyumlu kalır. | Yalnız istemci doğrulaması doğrudan API çağrılarıyla atlatılabilirdi. |
| Tekrarlanabilir stok tohumlamasını `ON CONFLICT DO NOTHING` ile ayrı komut (`seed:stock`) yapmak | İlk kurulumda demo stoğu sağlanırken mevcut siparişler, müşteri kayıtları ve yönetici stok güncellemeleri asla ezilmez. | Stok kontrolünü gevşetmek veya veritabanını sıfırlamak tutarlılık garantilerini bozardı. |
| Çok renkli ürünlerde `colorImages` eşlemesiyle renk bazlı görsel sunmak | Renk seçildiğinde ilgili WebP görseli anında gösterilir; mevcut yönetici yükleme ve sıralama sözleşmeleri bozulmaz. | Her renk için ayrı ürün belgesi açmak katalog listesini tekrarlarla şişirirdi. |

Yönetici oturumları tek BFF sürecinde, müşteri oturumları ise PostgreSQL'de kalıcı olarak tutulur. Ödeme ekranı yalnız sahte sağlayıcıyla çalışır. Gerçek sağlayıcı entegrasyonunda yerel sonuç seçimi kaldırılmalıdır.

## 5. aşama · Ödeme sonuçları ve iade

| Karar | Gerekçe | Düşünülen alternatif |
| --- | --- | --- |
| İptal nedenini sipariş durumuyla aynı işlemde kaydetmek | Reddin ve süre dolumunun stok etkisi aynı. Müşteri ve yönetici iptal nedenini geçmişte de görebilir. Eski kayıtlarda neden boş kalır. | Ödeme durumundan neden çıkarmak, geç ödeme iadesinde veya servis kesintisinde yanlış sonuç verebilirdi. |
| Siparişin kilit altında değerlendirilen süresine öncelik vermek | Geç başarı iade edilir. Stok yalnız ilk iptalde geri açılır. Eşzamanlı iade istekleri tek olay üretir. | Tarayıcı saati ve bağımsız stok güncellemeleri yarış koşulu yaratırdı. |
| Üç görünümde ortak durum metni kullanmak | Misafir, müşteri ve yönetici aynı iptal nedenini görür. Ödeme kaydı henüz oluşmadıysa null, servis erişilemiyorsa ödeme alanı eksik döner. | Ödeme kesintisinde tüm sipariş detayını gizlemek müşterinin mevcut durumu görmesini engellerdi. |
| İptal sonrası belirsiz ödeme durumlarını en fazla beş kez artan aralıklarla yenilemek | Geç iade ve kısa kesinti sonrası sonuç görülebilir. Süre dolunca kullanıcı elle yenileyebilir. | Sabit aralıkla sürekli sorgulama, ödeme kaydı beklemede kalırsa gereksiz trafik üretirdi. |

## 6. aşama · Sürekli entegrasyon ve tarayıcı testleri

| Karar | Gerekçe | Düşünülen alternatif |
| --- | --- | --- |
| GitHub Actions üzerinde PR ve main gönderimlerinde aynı npm komutlarını kullanmak | Kilit dosyasıyla kurulum, statik kontroller, derleme, Testcontainers ve Playwright ayrı adımlarda izlenir. | Tek komut hata kaynağını ayırmayı zorlaştırırdı. |
| Playwright için ayrı Compose projesi, rastgele loopback portu ve tmpfs kullanmak | Her çalıştırmada başlangıç stoğu öngörülebilir. Mevcut demo veritabanları ve yapılandırma dosyası korunur. | Paylaşılan demo stoğu, önceki siparişlerin sonucuna bağımlılık yaratırdı. |
| Süre dolumu testinde yalnız geçici siparişin tarihini geriye almak | Gerçek işçi, kilit ve stok iadesi yolu 15 dakika beklemeden sınanır. | Üretim koduna test için değişken süre eklemek işlem kurallarını değiştirebilirdi. |
| GitHub Actions bağımlılıklarını tam commit SHA değerleriyle sabitlemek | CI her çalışmada doğrulanmış eylem sürümünü kullanır. | Ana sürüm etiketleri farklı commit’lere taşınabilir. |
