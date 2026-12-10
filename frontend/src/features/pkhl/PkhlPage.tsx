import { useState } from "react";
import { useAuth } from "@/shared/auth/AuthProvider";
import { Icon } from "@/shared/ui/Icon";
import { ContractListPage } from "@/features/contracts/ContractListPage";
import { PkhlZipImport } from "./PkhlZipImport";

/** PKHL — perjanjian kerja harian lepas karyawan PHL (termasuk impor ZIP harian). */
export default function PkhlPage() {
  const { canEdit } = useAuth();
  const [zip, setZip] = useState(false);
  return (
    <>
      <ContractListPage
        kind="pkhl"
        extraActions={
          canEdit("pkhl") ? (
            <button type="button" className="secondary" onClick={() => setZip(true)}>
              <Icon name="upload" /> Impor ZIP harian
            </button>
          ) : null
        }
      />
      {zip && <PkhlZipImport onClose={() => setZip(false)} />}
    </>
  );
}
