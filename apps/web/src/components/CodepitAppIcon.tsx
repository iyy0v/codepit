// The production icon, as GitHub shows the Codepit app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/codepit-black-web-apple-touch-180.png";

export function CodepitAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
