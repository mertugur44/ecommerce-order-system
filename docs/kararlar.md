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
