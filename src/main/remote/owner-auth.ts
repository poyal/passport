// A grant belongs to the current local registration and one signed peer ID.
// Nothing is serialized, and administrative requests never consume a grant.
export class OrbitAuthorization {
  private generation = 0;
  private identity?: string;
  private grants = new Set<string>();
  private prompting = false;

  get remembered() {
    return [...this.grants];
  }
  clear() {
    this.generation++;
    this.grants.clear();
  }
  revoke(id: string) {
    this.grants.delete(id);
    this.generation++;
  }
  sync(identity: string | undefined, active: (id: string) => boolean) {
    if (this.identity !== identity) {
      this.clear();
      this.identity = identity;
    }
    for (const id of this.grants) if (!active(id)) this.revoke(id);
  }

  async authorize(
    connection: { device: string; remember: boolean } | undefined,
    current: () => boolean,
    prompt: () => Promise<void>,
  ) {
    const initial = this.generation;
    const check = () => {
      if (initial !== this.generation || !current())
        throw Error(
          "잠금 또는 기기 상태 변경으로 인증을 중단했습니다. 다시 시도하세요.",
        );
    };
    check();
    if (connection && this.grants.has(connection.device)) return;
    if (this.prompting) throw Error("진행 중인 OS 인증을 먼저 완료하세요.");
    this.prompting = true;
    try {
      await prompt();
      check();
      if (connection?.remember) this.grants.add(connection.device);
    } finally {
      this.prompting = false;
    }
  }
}
