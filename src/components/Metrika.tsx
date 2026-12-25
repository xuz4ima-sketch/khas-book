/** Yandex.Metrika: rendered only when settings.metrikaId is set. The inline snippet is static, so the CSP hash covers it. */
export default function Metrika({ id }: { id: string }) {
  if (!/^\d{5,12}$/.test(id)) return null;
  const code = `(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})(window,document,"script","https://mc.yandex.ru/metrika/tag.js","ym");window.__ymId=${id};ym(${id},"init",{clickmap:true,trackLinks:true,accurateTrackBounce:true,webvisor:false});`;
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
