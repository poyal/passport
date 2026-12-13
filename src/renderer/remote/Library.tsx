import { useState } from "react";
import { ArrowUpRight, Layers, Search, Server } from "lucide-react";
import type { RemoteWorkspace } from "../../shared/remote";
import { Empty } from "../components";

export function RemoteLibrary({
  hosts,
  state,
  disabled,
  open,
}: {
  hosts: boolean;
  state: RemoteWorkspace;
  disabled: boolean;
  open: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const Icon = hosts ? Server : Layers;
  const title = hosts ? "호스트" : "템플릿";
  const items = hosts
    ? state.hosts.filter((h) => h.protocol === "ssh")
    : state.templates;
  const filtered = items.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="workspace-library">
      <div className="page-heading">
        <div>
          <h1>{title}</h1>
          <p>
            {hosts
              ? "원격 기기에 저장한 SSH 호스트를 새 탭에서 엽니다."
              : "원격 기기에 저장한 탭과 분할 배치를 새 탭에서 엽니다."}
          </p>
        </div>
        <div className="search-box">
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={title + " 검색"}
            aria-label={title + " 검색"}
          />
        </div>
      </div>
      <div className="workspace-template-list" aria-label={"저장된 " + title}>
        {!filtered.length && (
          <Empty
            icon={<Icon size={28} />}
            title={
              items.length
                ? "검색 결과가 없습니다"
                : hosts
                  ? "저장된 SSH 호스트가 없습니다"
                  : "저장된 템플릿이 없습니다"
            }
            description={
              items.length
                ? "다른 이름을 검색하세요."
                : "원격 기기의 Passport에서 먼저 저장해 주세요."
            }
          />
        )}
        {filtered.map((item) => (
          <div key={item.id} className="workspace-template-row">
            <button
              className="workspace-template-open"
              disabled={disabled}
              onClick={() => open(item.id)}
            >
              <span className="workspace-mark">
                <Icon size={20} />
              </span>
              <strong className="workspace-template-name">{item.name}</strong>
              <span className="pill">
                {hosts ? "SSH 연결" : "새 탭에서 열기"}
              </span>
              <ArrowUpRight size={16} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
