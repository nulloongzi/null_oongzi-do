// sw.js — 답글 푸시를 받아 보여 주는 서비스 워커. 화면·파일을 캐시하지 않는다(fetch 를 듣지 않음).
// 등록: js/support-push.js, 보내는 쪽: functions/support-push.js
self.addEventListener('push', function (e) {
    var d = {};
    try { d = (e.data && e.data.json()) || {}; } catch (err) { /* 모양이 달라도 알림은 보여 준다 */ }
    e.waitUntil(self.registration.showNotification(d.title || '누룽지도', {
        body: d.body || '', tag: d.tag, icon: 'assets/icon-192.png', data: { url: d.url }
    }));
});

self.addEventListener('notificationclick', function (e) {
    e.notification.close();
    var url = new URL('support.html', self.registration.scope);
    try {
        var u = new URL(e.notification.data.url);
        if (u.origin === url.origin) url = u;   // 다른 사이트로는 가지 않는다
    } catch (err) { /* 고객센터로 */ }
    e.waitUntil(self.clients.openWindow(url.href));
});
