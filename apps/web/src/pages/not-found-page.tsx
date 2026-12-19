import { CustomerErrorState } from "@/components/customer/customer-error-state";

export default function NotFoundPage() {
  return (
    <CustomerErrorState
      title="Halaman Tidak Ditemukan"
      message="Alamat yang Anda tuju tidak tersedia. Silakan scan ulang QR meja atau kembali ke beranda."
      backHref="/"
      backLabel="Kembali ke Beranda"
    />
  );
}
