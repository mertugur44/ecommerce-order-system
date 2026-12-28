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
