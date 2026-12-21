/**
 * 본문 양옆에 ToC 패널과 여백 각주를 놓을 수 있는 화면인지 알려 준다.
 * _sass/abstracts/_variables.scss의 $panel-breakpoint와 같아야 한다.
 */
export const panelMode = matchMedia('(min-width: 1290px)');
