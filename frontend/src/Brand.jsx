import logo from './assets/alpha-logo.webp';

// Alpha Software mark with the product name under it.
export default function Brand() {
  return <span className="brand"><img src={logo} alt="" width="40" height="40" /><span><b>Alpha Software</b><small>Voice Assistants</small></span></span>;
}
