import qrcode from "qrcode-generator";

export default function Qr({ uri }: { uri: string }) {
  const code = qrcode(0, "M");
  code.addData(uri);
  code.make();
  return (
    <img
      src={code.createDataURL(4, 4)}
      alt="动态验证码绑定二维码"
      width={200}
      height={200}
    />
  );
}
