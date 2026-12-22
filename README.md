# Garcello – Expert Week (iOS 10 / iPhone 5)

Friday Night Funkin' style web build of **Smoke 'Em Out Struggle** (Garcello week), **Expert only**, optimized for **iPhone 5 / iOS 10.3.4**.

Nhạc (Inst + Voices) được **embed hoàn toàn trong JavaScript** — không còn file `.mp3`.

## Tính năng

- 4 bài Expert: Headache · Nerves · Release · Fading
- Web Audio API (`webkitAudioContext` trên iOS)
- Sprite đã scale nhỏ cho máy yếu
- `resScale` 0.50 trên iPhone 5 (~30 FPS)
- Panel **Giảm lag**: bỏ BG / Voices / nốt đối thủ / sprites
- Offline qua Application Cache (Safari iOS 10)

## Chạy local

Cần HTTP server (Safari iOS 10 hạn chế `file://` với script lớn):

```bash
# Cách 1
python3 -m http.server 8080

# Cách 2
npx serve
```

Mở trình duyệt: `http://localhost:8080`  
Trên iPhone (cùng Wi‑Fi): `http://IP-máy-PC:8080`

**Gợi ý iPhone 5:** Add to Home Screen → mở như app. Nếu còn cache cũ: Settings → Safari → Clear History and Website Data.

## Cấu trúc

```
├── index.html
├── game.js                 # logic game
├── style.css
├── chart-data.js           # chart Expert
├── note-atlas-data.js
├── char-atlas-data.js
├── audio-headache.js       # nhạc base64 (load khi chơi)
├── audio-nerves.js
├── audio-release.js
├── audio-fading.js
├── game.appcache           # offline iOS 10
└── assets/                 # ảnh + XML (không có MP3)
```

Nhạc chỉ được nạp khi chọn bài → decode → xóa base64 khỏi RAM để đỡ nặng trên iPhone 5.

## GitHub Pages

1. Vào **Settings → Pages**
2. Source: **Deploy from a branch** → `main` / root
3. Đợi vài phút, mở `https://<user>.github.io/<repo>/`

> Lưu ý: file audio JS khá lớn (~23 MB tổng). Clone có thể hơi lâu; GitHub Pages vẫn serve được.

## Điều khiển

| PC | Mobile |
|----|--------|
| A S W D hoặc ← ↓ ↑ → | Chạm 4 lane dưới màn hình |
| P / Esc | Pause |

## Lag trên máy yếu

Bật **Giảm lag** trên menu:

- Bỏ BG
- Bỏ Voices
- Bỏ nốt đối thủ
- Bỏ sprites

## Ghi chú kỹ thuật

- iOS 10: dùng XHR fallback + `decodeAudioData`
- Không phụ thuộc MP3 trên disk
- AppCache manifest đã cập nhật (chỉ JS + ảnh)

## Nguồn gốc

Dựa trên mod Garcello (Smoke 'Em Out Struggle). Bản này chỉnh riêng cho web + iPhone 5 / iOS 10, Expert only.

---

*Nếu fork: nhớ cập nhật `game.appcache` khi thêm/xóa file trong CACHE list.*
