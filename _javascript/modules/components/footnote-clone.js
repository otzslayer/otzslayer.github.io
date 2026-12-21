/**
 * 본문의 각주 번호가 가리키는 각주를 각주 목록에서 찾아 내용을 복사한다.
 *
 * @param {HTMLAnchorElement} ref 본문의 각주 번호 링크
 * @param {() => void} [onOpenImage] 복사한 그림을 눌러 크게 보기 직전에 부를 함수
 * @returns {ChildNode[] | null} 복사한 내용. 각주가 없으면 null
 */
export function cloneFootnote(ref, onOpenImage) {
  const footnote = document.getElementById(decodeURIComponent(ref.hash.slice(1)));
  if (!footnote) return null;

  const clone = footnote.cloneNode(true);
  clone.querySelectorAll('a.reversefootnote').forEach((a) => a.remove());
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));

  // 로딩 애니메이션을 지우는 이벤트(img-loading.js)는 원래 그림에만 걸려 있다.
  clone.querySelectorAll('img').forEach((img) => {
    img.addEventListener('load', () => img.parentElement.classList.remove('shimmer', 'blur'), { once: true });
  });

  // 복사한 그림 링크에는 GLightbox가 붙어 있지 않으므로 원래 각주의 링크를 대신 누른다.
  const originals = footnote.querySelectorAll('a.popup');
  clone.querySelectorAll('a.popup').forEach((a, i) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      onOpenImage?.();
      originals[i]?.click();
    });
  });

  return [...clone.childNodes];
}
