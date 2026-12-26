    // Bounded spans avoid reading into neighbouring dirty rectangles.
    // Multiple of 8 input pixels per AVX2 step, scalar tail and fallback.
    public static bool FastPixels;
    static void SwizzleRow(Span<byte> row){
        if(FastPixels&&Avx2.IsSupported){
            var m=Vector128.Create((byte)2,1,0,3,6,5,4,7,10,9,8,11,14,13,12,15);
            var swap=Vector256.Create(m,m);
            var opaque=Vector256.Create(0xff000000u).AsByte();
            while(row.Length>=32){
                var v=Avx2.Or(Avx2.Shuffle(MemoryMarshal.Read<Vector256<byte>>(row),swap),opaque);
                MemoryMarshal.Write(row,in v);
                row=row.Slice(32);
            }
        }
        var tail=MemoryMarshal.Cast<byte,uint>(row);
        for(int i=0;i<tail.Length;i++){
            uint c=tail[i];tail[i]=0xff000000|(c&0xff00)|((c&255)<<16)|((c>>16)&255);
        }
    }
    // Four output pixels from eight pixels on each source row. Sum all
    // four channel values before rounding, exactly like the scalar path.
    static void ReduceRow(ReadOnlySpan<byte> top,ReadOnlySpan<byte> bottom,Span<byte> target){
        var m=Vector128.Create((byte)0,4,1,5,2,6,3,7,8,12,9,13,10,14,11,15);
        var regroup=Vector256.Create(m,m);
        var ones=Vector256.Create((sbyte)1);
        var two=Vector256.Create((short)2);
        var opaque=Vector128.Create(0xff000000u).AsByte();
        while(target.Length>=16){
            var a=Avx2.Shuffle(MemoryMarshal.Read<Vector256<byte>>(top),regroup);
            var b=Avx2.Shuffle(MemoryMarshal.Read<Vector256<byte>>(bottom),regroup);
            var sum=Avx2.Add(Avx2.MultiplyAddAdjacent(a,ones),Avx2.MultiplyAddAdjacent(b,ones));
            var rounded=Avx2.ShiftRightLogical(Avx2.Add(sum,two),2);
            var result=Sse2.Or(Sse2.PackUnsignedSaturate(rounded.GetLower(),rounded.GetUpper()),opaque);
            MemoryMarshal.Write(target,in result);
            top=top.Slice(32);bottom=bottom.Slice(32);target=target.Slice(16);
        }
    }
