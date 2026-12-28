/** Yandex.Metrika: rendered only when settings.metrikaId is set, never runs on /admin/; starts 1.5 s after the page has loaded, so it never competes with the page itself. The inline snippet is static, so the CSP hash covers it. */
export default function Metrika({ id }: { id: string }) {
  if (!/^\d{5,12}$/.test(id)) return null;
  // the ym() queue and the init call are set up at once (goals reached early are kept), only tag.js waits
  // not on the admin page: the owner's work (orders with names and phones) is nobody's statistics
  const code = `window.ym=window.ym||function(){(ym.a=ym.a||[]).push(arguments)};if(location.pathname.indexOf("/admin/")<0){ym.l=1*new Date();window.__ymId=${id};ym(${id},"init",{clickmap:true,trackLinks:true,accurateTrackBounce:true,webvisor:false});addEventListener("load",function(){setTimeout(function(){var k=document.createElement("script");k.async=1;k.src="https://mc.yandex.ru/metrika/tag.js";document.head.appendChild(k)},1500)})}`;
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
