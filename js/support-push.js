// support-push.js — 신고·문의의 답이 오면 이 기기로 푸시 받기. 지도와 고객센터가 함께 쓴다.
// 기기 정보는 그 글에만 붙고, 서버가 답을 보낸 뒤 지운다(functions/support-push.js).
// Depends on: firebase-init.js(window.firebaseCallable), i18n.js, support-receipts.js, sw.js
(function () {
    // 아이폰은 홈 화면에 추가한 웹앱에서만, 인스타그램 같은 앱 안 화면에서는 대개 안 된다.
    // 그런 곳에서는 묻지 않는다.
    function canAsk() {
        return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
            && window.Notification.permission !== 'denied' && !!window.firebaseCallable;
    }

    function keyBytes(s) {
        var raw = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
        var out = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out;
    }

    function subscribe(call) {
        return Promise.all([
            navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }),
            call({ op: 'key' })
        ]).then(function (r) {
            var pm = r[0].pushManager;
            var opts = { userVisibleOnly: true, applicationServerKey: keyBytes(r[1].data.key) };
            return pm.subscribe(opts).catch(function (e) {
                if (!e || e.name !== 'InvalidStateError') throw e;
                // 다른 키로 받은 옛 구독이 남아 있을 때
                return pm.getSubscription()
                    .then(function (s) { return s && s.unsubscribe(); })
                    .then(function () { return pm.subscribe(opts); });
            });
        });
    }

    // 버튼을 누른 그 순간에 불러야 한다(권한 창은 누른 직후에만 뜬다).
    // 결과: 'ok' | 'denied' | 'closed'(이미 답이 옴). 실패하면 reject.
    function enable(id) {
        return Promise.resolve(window.Notification.requestPermission()).then(function (p) {
            if (p !== 'granted') return 'denied';
            var call = window.firebaseCallable('supportPush');
            if (!call) throw new Error('no-functions');
            return subscribe(call).then(function (sub) {
                var j = sub.toJSON();
                return call({
                    op: 'add', id: id, uid: window.supportReceipts.uidOf(id), lang: window.currentLang === 'en' ? 'en' : 'ko',
                    device: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }
                });
            }).then(function (res) {
                if (res.data.status !== 'ok') return res.data.status;
                window.supportReceipts.markPush(id);
                if (window.track) window.track('support_push_on');
                return 'ok';
            });
        });
    }

    function isOn(id) {
        return 'Notification' in window && window.Notification.permission === 'granted' && window.supportReceipts.hasPush(id);
    }

    // 켠 결과를 알려 줄 문구
    var MSG = { ok: 'sp_push_on', denied: 'sp_push_denied', closed: 'sp_push_closed' };
    function enableWithMessage(id) {
        return enable(id).catch(function (e) {
            console.warn('답글 푸시 켜기 실패:', e && e.message);
            return 'error';
        }).then(function (r) { return { result: r, text: window.t(MSG[r] || 'sp_push_error') }; });
    }

    // 지도에서 글을 보낸 직후. 물어볼 수 없는 기기면 접수 안내만 한다.
    function offer(id, doneText) {
        if (!id || !canAsk()) { window.showToast(doneText); return; }
        window.nzConfirm({
            title: window.t('sp_push_ask'), message: doneText,
            confirm: window.t('sp_push_btn'), cancel: window.t('sp_push_later')
        }).then(function (yes) {
            if (yes) enableWithMessage(id).then(function (r) { window.showToast(r.text); });
        });
    }

    window.supportPush = { canAsk: canAsk, isOn: isOn, enable: enableWithMessage, offer: offer };
})();
