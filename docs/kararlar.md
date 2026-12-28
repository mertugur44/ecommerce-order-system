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
| Üç denemeden sonra kaynak konumuyla birlikte ilgili hata konusuna yazılır. Hata konusu onaylanmazsa kaynak konumu ilerletilmez. | Hatalı olay izlenebilir ve yeniden işlenebilir. | Sonsuz tüketici döngüsü aynı bölümde sonraki olayları bloke ederdi. |
| Ödeme süresi siparişin kalıcı oluşturulma zamanından hesaplanır. Periyodik tarama ve ödeme tüketicisi satır kilidi altında aynı süreyi kontrol eder. | Yeniden başlatma süreyi sıfırlamaz. Eşzamanlı iptal ve ödeme stok iadesini iki kez çalıştıramaz. | Bellekte sipariş başına zamanlayıcı süreç kapanınca kaybolurdu. |
| İptal edilen siparişin geç ödemesi iade edilir ve sipariş IPTAL kalır. Normal iade yalnız onaylı siparişte başlatılır. | İptalde açılan stok ikinci kez eklenmez. Normal iadede stok ancak PaymentRefunded geldiğinde açılır. | İptalden sonra siparişi onaylamak veya yeniden stok eklemek tutarsızlık yaratırdı. |
| Ödeme sağlayıcısı bir arayüz üzerinden bağlanır. Yerel yönetici sahte sonucun başarılı veya başarısız olmasını seçer. | Ağ veya kart verisi olmadan kararlı testler yapılabilir. İptal bilgisi ödeme kaydında saklanır. | Rastgele sonuçlar tekrarlanabilir hata testlerini zorlaştırırdı. |

Yerelde Apache Kafka tek düğümde çalışır. TypeScript istemcisi olarak yerel ikili bağımlılık gerektirmeyen @platformatic/kafka kullanılır. Sipariş ve ödeme servisleri birbirlerinin veritabanına bağlanmaz. Stok iadesi yönetici stok eklemesinden sonra da yapılabilsin diye stok sütunu bigint olarak genişletildi.

Süre kontrolü satır kilidi alındıktan sonra yapılır. PostgreSQL, aynı sorguda kilit beklerken daha önce hesaplanan süreyi kullanabilir. Kilitli satır önce ayrı bir ara sonuçta alınır. Böylece bekleme sırasında 15 dakikayı aşan ödeme iptal ve iade akışına girer.

## 5. aşama için dış ödeme sağlayıcısı riski

Sahte sağlayıcının işlem içinde çağrılması yerel testlerde güvenlidir. Gerçek sağlayıcı tahsilatı veya iadeyi tamamladıktan sonra ağ yanıtı kaybolabilir ya da PostgreSQL işlemi geri alınabilir. Veritabanı geri alması dış işlemi geri almaz. Aynı çağrıyı yeniden göndermek ikinci bir tahsilat veya iade yaratabilir. Ağ beklerken satır kilidini tutmak da diğer işlemleri geciktirir.

Gerçek entegrasyon öncesinde tahsilat ve iade için ayrı, kalıcı işlem kimlikleriyle niyet kaydı oluşturulmalı. Sağlayıcı çağrısı veritabanı işlemi dışında yapılmalı. Sağlayıcının desteklediği tekrar önleme mekanizması doğrulanmalı ve varsa aynı işlem anahtarı kullanılmalı. Belirsiz sonuçta yeniden denemeden önce sağlayıcıdan işlem durumu sorgulanmalı. Sonuç doğrulanamıyorsa işlem mutabakat için bekletilmeli. Doğrulanmış sonuç ve ilgili outbox olayı tek yerel işlemde kaydedilmeli. Sağlayıcı başarısından hemen sonra süreç kesintisi ve yanıt kaybı ayrı kabul testleri olmalı.
