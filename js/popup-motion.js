// popup-motion.js — 가운데 팝업(도시락 · 내 카드)이 누른 버튼에서 나와 그 버튼으로 돌아간다(M05). 앱 center_popup.dart 와 같다.
//   window.popIn(overlay, buttonId)    overlay 를 보이게 한 뒤 부른다
//   window.popOut(overlay, buttonId)   overlay.style.display 는 바로 none 이 된다(열림 판단은 그대로).
//                                      들어가는 동안만 .leaving 이 화면에 남긴다
// Depends on: spring.js(calmMotion)
(function () {
    var SPRING = 'cubic-bezier(0.34, 1.36, 0.64, 1)';

    function card(overlay) { return overlay.firstElementChild; }
    // 카드 가운데에서 버튼 가운데까지. 버튼이 숨어 있으면(픽업 탭) 아래쪽에서
    function away(overlay, buttonId) {
        var btn = document.getElementById(buttonId), b = btn && btn.getBoundingClientRect(), c = card(overlay).getBoundingClientRect();
        var x = b && b.width ? b.left + b.width / 2 : window.innerWidth / 2;
        var y = b && b.width ? b.top + b.height / 2 : window.innerHeight;
        return 'translate(' + (x - c.left - c.width / 2) + 'px,' + (y - c.top - c.height / 2) + 'px) scale(0.12)';
    }
    function stop(overlay) {
        (overlay._pop || []).forEach(function (a) { a.cancel(); });
        overlay._pop = null;
        overlay.classList.remove('leaving');
    }

    window.popIn = function (overlay, buttonId) {
        stop(overlay);
        if (window.calmMotion() || !overlay.animate) return;
        var from = away(overlay, buttonId);
        overlay._pop = [
            overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' }),
            card(overlay).animate([{ transform: from }, { transform: 'none' }], { duration: 420, easing: SPRING })
        ];
    };
    window.popOut = function (overlay, buttonId) {
        if (overlay.style.display === 'none' || !overlay.style.display) return;
        stop(overlay);
        if (window.calmMotion() || !overlay.animate) { overlay.style.display = 'none'; return; }
        var to = away(overlay, buttonId), btn = document.getElementById(buttonId);
        overlay.classList.add('leaving');
        overlay.style.display = 'none';
        var fade = overlay.animate([{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0 }], { duration: 260, easing: 'linear', fill: 'forwards' });
        overlay._pop = [
            fade,
            card(overlay).animate([{ transform: 'none' }, { transform: to }], { duration: 260, easing: 'cubic-bezier(0.5, 0, 0.75, 0.6)', fill: 'forwards' })
        ];
        fade.onfinish = function () {
            stop(overlay);
            if (btn && btn.animate) btn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
        };
    };
})();
