const link = document.querySelector('.home-3d-visual');
const poster = link?.querySelector('img');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const portrait = matchMedia('(max-width: 680px)');
if (poster && 'IntersectionObserver' in window && !reduce.matches) {
    const video = document.createElement('video');
    video.preload = 'none';
    video.muted = video.defaultMuted = true;
    video.autoplay = video.loop = video.playsInline = true;
    video.poster = poster.currentSrc || poster.src;
    video.setAttribute('muted', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'display:block;position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;pointer-events:none';
    if (video.canPlayType('video/mp4; codecs="avc1.42E01E"')) {
        poster.after(video);
        let inView = false;
        let unavailable = false;
        function restorePoster() {
            video.style.opacity = '0';
        }
        function applyShape() {
            if (portrait.matches) link.style.aspectRatio = '390 / 844';
            else link.style.removeProperty('aspect-ratio');
        }
        function update() {
            if (!inView || reduce.matches || document.hidden || unavailable) {
                video.pause();
                if (reduce.matches || unavailable) restorePoster();
                return;
            }
            const src = '/media/assembly-' + (portrait.matches ? 'tall' : 'wide') + '.mp4';
            if (video.getAttribute('src') !== src) {
                video.style.opacity = '0';
                video.src = src;
            }
            video.play().catch(error => {
                if (error.name === 'AbortError') return;
                unavailable = true;
                restorePoster();
            });
        }
        video.addEventListener('playing', () => {
            if (!inView || reduce.matches || unavailable) { video.pause(); return; }
            applyShape();
            video.style.opacity = '1';
        });
        video.addEventListener('error', () => { unavailable = true; restorePoster(); });
        new IntersectionObserver(([entry]) => {
            inView = entry.isIntersecting;
            update();
        }).observe(link);
        document.addEventListener('visibilitychange', update);
        applyShape();
        portrait.addEventListener('change', () => { applyShape(); update(); });
        reduce.addEventListener('change', update);
    }
}
