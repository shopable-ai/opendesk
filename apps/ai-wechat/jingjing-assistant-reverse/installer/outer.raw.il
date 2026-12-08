.assembly extern mscorlib
{
  .ver 4:0:0:0
  .publickeytoken = (B7 7A 5C 56 19 34 E0 89 ) // .z\V.4..
}
.assembly extern System.Windows.Forms
{
  .ver 4:0:0:0
  .publickeytoken = (B7 7A 5C 56 19 34 E0 89 ) // .z\V.4..
}
.assembly extern System.Drawing
{
  .ver 4:0:0:0
  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A ) // .?_....:
}
.assembly extern System.IO.Compression
{
  .ver 4:0:0:0
  .publickeytoken = (B7 7A 5C 56 19 34 E0 89 ) // .z\V.4..
}
.assembly extern System.IO.Compression.FileSystem
{
  .ver 4:0:0:0
  .publickeytoken = (B7 7A 5C 56 19 34 E0 89 ) // .z\V.4..
}
.assembly extern System
{
  .ver 4:0:0:0
  .publickeytoken = (B7 7A 5C 56 19 34 E0 89 ) // .z\V.4..
}
.assembly extern System.Core
{
  .ver 4:0:0:0
  .publickeytoken = (B7 7A 5C 56 19 34 E0 89 ) // .z\V.4..
}
.assembly extern Microsoft.CSharp
{
  .ver 4:0:0:0
  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A ) // .?_....:
}
.assembly 'stub'
{
  .custom instance void class [mscorlib]System.Runtime.CompilerServices.CompilationRelaxationsAttribute::'.ctor'(int32) =  (01 00 08 00 00 00 00 00 ) // ........

  .custom instance void class [mscorlib]System.Runtime.CompilerServices.RuntimeCompatibilityAttribute::'.ctor'() =  (
		01 00 01 00 54 02 16 57 72 61 70 4E 6F 6E 45 78   // ....T..WrapNonEx
		63 65 70 74 69 6F 6E 54 68 72 6F 77 73 01       ) // ceptionThrows.

  .hash algorithm 0x00008004
  .ver  0:0:0:0
}
.module stub.exe // GUID = {C08AEA47-F8AE-429D-AB6D-07DAEFB20380}


.namespace JJSetup
{
  .class private auto ansi beforefieldinit SliceStream
  	extends [mscorlib]System.IO.Stream
  {
    .field  private initonly  class [mscorlib]System.IO.Stream baseStream
    .field  private initonly  int64 start
    .field  private initonly  int64 length
    .field  private  int64 pos

    // method line 1
    .method public hidebysig specialname rtspecialname 
           instance default void '.ctor' (class [mscorlib]System.IO.Stream baseStream, int64 start, int64 length)  cil managed 
    {
        // Method begins at RVA 0x2050
	// Code size 36 (0x24)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  call instance void class [mscorlib]System.IO.Stream::'.ctor'()
	IL_0006:  ldarg.0 
	IL_0007:  ldarg.1 
	IL_0008:  stfld class [mscorlib]System.IO.Stream JJSetup.SliceStream::baseStream
	IL_000d:  ldarg.0 
	IL_000e:  ldarg.2 
	IL_000f:  stfld int64 JJSetup.SliceStream::start
	IL_0014:  ldarg.0 
	IL_0015:  ldarg.3 
	IL_0016:  stfld int64 JJSetup.SliceStream::length
	IL_001b:  ldarg.0 
	IL_001c:  ldc.i4.0 
	IL_001d:  conv.i8 
	IL_001e:  stfld int64 JJSetup.SliceStream::pos
	IL_0023:  ret 
    } // end of method SliceStream::.ctor

    // method line 2
    .method public virtual hidebysig specialname 
           instance default bool get_CanRead ()  cil managed 
    {
        // Method begins at RVA 0x2075
	// Code size 2 (0x2)
	.maxstack 8
	IL_0000:  ldc.i4.1 
	IL_0001:  ret 
    } // end of method SliceStream::get_CanRead

    // method line 3
    .method public virtual hidebysig specialname 
           instance default bool get_CanSeek ()  cil managed 
    {
        // Method begins at RVA 0x2078
	// Code size 2 (0x2)
	.maxstack 8
	IL_0000:  ldc.i4.1 
	IL_0001:  ret 
    } // end of method SliceStream::get_CanSeek

    // method line 4
    .method public virtual hidebysig specialname 
           instance default bool get_CanWrite ()  cil managed 
    {
        // Method begins at RVA 0x207b
	// Code size 2 (0x2)
	.maxstack 8
	IL_0000:  ldc.i4.0 
	IL_0001:  ret 
    } // end of method SliceStream::get_CanWrite

    // method line 5
    .method public virtual hidebysig specialname 
           instance default int64 get_Length ()  cil managed 
    {
        // Method begins at RVA 0x207e
	// Code size 7 (0x7)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  ldfld int64 JJSetup.SliceStream::length
	IL_0006:  ret 
    } // end of method SliceStream::get_Length

    // method line 6
    .method public virtual hidebysig specialname 
           instance default int64 get_Position ()  cil managed 
    {
        // Method begins at RVA 0x2086
	// Code size 7 (0x7)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  ldfld int64 JJSetup.SliceStream::pos
	IL_0006:  ret 
    } // end of method SliceStream::get_Position

    // method line 7
    .method public virtual hidebysig specialname 
           instance default void set_Position (int64 'value')  cil managed 
    {
        // Method begins at RVA 0x208e
	// Code size 8 (0x8)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  ldarg.1 
	IL_0002:  stfld int64 JJSetup.SliceStream::pos
	IL_0007:  ret 
    } // end of method SliceStream::set_Position

    // method line 8
    .method public virtual hidebysig 
           instance default int32 Read (unsigned int8[] buffer, int32 offset, int32 count)  cil managed 
    {
        // Method begins at RVA 0x2098
	// Code size 88 (0x58)
	.maxstack 4
	.locals init (
		int64	V_0,
		int32	V_1)
	IL_0000:  ldarg.0 
	IL_0001:  ldfld int64 JJSetup.SliceStream::length
	IL_0006:  ldarg.0 
	IL_0007:  ldfld int64 JJSetup.SliceStream::pos
	IL_000c:  sub 
	IL_000d:  stloc.0 
	IL_000e:  ldloc.0 
	IL_000f:  ldc.i4.0 
	IL_0010:  conv.i8 
	IL_0011:  bgt.s IL_0015

	IL_0013:  ldc.i4.0 
	IL_0014:  ret 
	IL_0015:  ldarg.3 
	IL_0016:  conv.i8 
	IL_0017:  ldloc.0 
	IL_0018:  ble.s IL_001e

	IL_001a:  ldloc.0 
	IL_001b:  conv.i4 
	IL_001c:  starg.s 3
	IL_001e:  ldarg.0 
	IL_001f:  ldfld class [mscorlib]System.IO.Stream JJSetup.SliceStream::baseStream
	IL_0024:  ldarg.0 
	IL_0025:  ldfld int64 JJSetup.SliceStream::start
	IL_002a:  ldarg.0 
	IL_002b:  ldfld int64 JJSetup.SliceStream::pos
	IL_0030:  add 
	IL_0031:  ldc.i4.0 
	IL_0032:  callvirt instance int64 class [mscorlib]System.IO.Stream::Seek(int64, valuetype [mscorlib]System.IO.SeekOrigin)
	IL_0037:  pop 
	IL_0038:  ldarg.0 
	IL_0039:  ldfld class [mscorlib]System.IO.Stream JJSetup.SliceStream::baseStream
	IL_003e:  ldarg.1 
	IL_003f:  ldarg.2 
	IL_0040:  ldarg.3 
	IL_0041:  callvirt instance int32 class [mscorlib]System.IO.Stream::Read(unsigned int8[], int32, int32)
	IL_0046:  stloc.1 
	IL_0047:  ldarg.0 
	IL_0048:  dup 
	IL_0049:  ldfld int64 JJSetup.SliceStream::pos
	IL_004e:  ldloc.1 
	IL_004f:  conv.i8 
	IL_0050:  add 
	IL_0051:  stfld int64 JJSetup.SliceStream::pos
	IL_0056:  ldloc.1 
	IL_0057:  ret 
    } // end of method SliceStream::Read

    // method line 9
    .method public virtual hidebysig 
           instance default int64 Seek (int64 offset, valuetype [mscorlib]System.IO.SeekOrigin origin)  cil managed 
    {
        // Method begins at RVA 0x20fc
	// Code size 69 (0x45)
	.maxstack 2
	.locals init (
		int64	V_0)
	IL_0000:  ldarg.2 
	IL_0001:  brtrue.s IL_0007

	IL_0003:  ldarg.1 
	IL_0004:  stloc.0 
	IL_0005:  br.s IL_001f

	IL_0007:  ldarg.2 
	IL_0008:  ldc.i4.1 
	IL_0009:  bne.un.s IL_0016

	IL_000b:  ldarg.0 
	IL_000c:  ldfld int64 JJSetup.SliceStream::pos
	IL_0011:  ldarg.1 
	IL_0012:  add 
	IL_0013:  stloc.0 
	IL_0014:  br.s IL_001f

	IL_0016:  ldarg.0 
	IL_0017:  ldfld int64 JJSetup.SliceStream::length
	IL_001c:  ldarg.1 
	IL_001d:  add 
	IL_001e:  stloc.0 
	IL_001f:  ldloc.0 
	IL_0020:  ldc.i4.0 
	IL_0021:  conv.i8 
	IL_0022:  bge.s IL_0027

	IL_0024:  ldc.i4.0 
	IL_0025:  conv.i8 
	IL_0026:  stloc.0 
	IL_0027:  ldloc.0 
	IL_0028:  ldarg.0 
	IL_0029:  ldfld int64 JJSetup.SliceStream::length
	IL_002e:  ble.s IL_0037

	IL_0030:  ldarg.0 
	IL_0031:  ldfld int64 JJSetup.SliceStream::length
	IL_0036:  stloc.0 
	IL_0037:  ldarg.0 
	IL_0038:  ldloc.0 
	IL_0039:  stfld int64 JJSetup.SliceStream::pos
	IL_003e:  ldarg.0 
	IL_003f:  ldfld int64 JJSetup.SliceStream::pos
	IL_0044:  ret 
    } // end of method SliceStream::Seek

    // method line 10
    .method public virtual hidebysig 
           instance default void Flush ()  cil managed 
    {
        // Method begins at RVA 0x214d
	// Code size 1 (0x1)
	.maxstack 8
	IL_0000:  ret 
    } // end of method SliceStream::Flush

    // method line 11
    .method public virtual hidebysig 
           instance default void SetLength (int64 'value')  cil managed 
    {
        // Method begins at RVA 0x214f
	// Code size 6 (0x6)
	.maxstack 8
	IL_0000:  newobj instance void class [mscorlib]System.NotSupportedException::'.ctor'()
	IL_0005:  throw 
    } // end of method SliceStream::SetLength

    // method line 12
    .method public virtual hidebysig 
           instance default void Write (unsigned int8[] buffer, int32 offset, int32 count)  cil managed 
    {
        // Method begins at RVA 0x2156
	// Code size 6 (0x6)
	.maxstack 8
	IL_0000:  newobj instance void class [mscorlib]System.NotSupportedException::'.ctor'()
	IL_0005:  throw 
    } // end of method SliceStream::Write

	.property instance bool CanRead ()
	{
		.get instance default bool JJSetup.SliceStream::get_CanRead () 
	}
	.property instance bool CanSeek ()
	{
		.get instance default bool JJSetup.SliceStream::get_CanSeek () 
	}
	.property instance bool CanWrite ()
	{
		.get instance default bool JJSetup.SliceStream::get_CanWrite () 
	}
	.property instance int64 Length ()
	{
		.get instance default int64 JJSetup.SliceStream::get_Length () 
	}
	.property instance int64 Position ()
	{
		.get instance default int64 JJSetup.SliceStream::get_Position () 
		.set instance default void JJSetup.SliceStream::set_Position (int64 'value') 
	}
  } // end of class JJSetup.SliceStream
}

.namespace JJSetup
{
  .class private auto ansi beforefieldinit Form1
  	extends [System.Windows.Forms]System.Windows.Forms.Form
  {
    .field  private initonly  string target
    .field  private initonly  bool testMode
    .field  private initonly  class [System.Windows.Forms]System.Windows.Forms.Label lbl
    .field  private initonly  class [System.Windows.Forms]System.Windows.Forms.ProgressBar bar
    .field  public  bool ok
    .field  private static initonly  string[] PreserveItems

    // method line 13
    .method public hidebysig specialname rtspecialname 
           instance default void '.ctor' (string target, bool testMode)  cil managed 
    {
        // Method begins at RVA 0x2160
	// Code size 346 (0x15a)
	.maxstack 3
	IL_0000:  ldarg.0 
	IL_0001:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::'.ctor'()
	IL_0006:  ldarg.0 
	IL_0007:  ldarg.1 
	IL_0008:  stfld string JJSetup.Form1::target
	IL_000d:  ldarg.0 
	IL_000e:  ldarg.2 
	IL_000f:  stfld bool JJSetup.Form1::testMode
	IL_0014:  ldarg.0 
	IL_0015:  ldstr bytearray (
	ac 4e ac 4e a9 52 4b 62 20 00 89 5b c5 88 0b 7a  // .N.N.RKb ..[...z
	8f 5e 01 )                                       // .^.
	
	IL_001a:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Text(string)
	IL_001f:  ldarg.0 
	IL_0020:  ldc.i4 480
	IL_0025:  ldc.i4 152
	IL_002a:  newobj instance void valuetype [System.Drawing]System.Drawing.Size::'.ctor'(int32, int32)
	IL_002f:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::set_ClientSize(valuetype [System.Drawing]System.Drawing.Size)
	IL_0034:  ldarg.0 
	IL_0035:  ldc.i4.1 
	IL_0036:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::set_StartPosition(valuetype [System.Windows.Forms]System.Windows.Forms.FormStartPosition)
	IL_003b:  ldarg.0 
	IL_003c:  ldc.i4.3 
	IL_003d:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::set_FormBorderStyle(valuetype [System.Windows.Forms]System.Windows.Forms.FormBorderStyle)
	IL_0042:  ldarg.0 
	IL_0043:  ldc.i4.0 
	IL_0044:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::set_MaximizeBox(bool)
	IL_0049:  ldarg.0 
	IL_004a:  ldc.i4.0 
	IL_004b:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::set_MinimizeBox(bool)
	IL_0050:  ldarg.0 
	IL_0051:  call valuetype [System.Drawing]System.Drawing.Color valuetype [System.Drawing]System.Drawing.Color::get_White()
	IL_0056:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_BackColor(valuetype [System.Drawing]System.Drawing.Color)
	IL_005b:  ldarg.0 
	IL_005c:  ldstr "Microsoft YaHei UI"
	IL_0061:  ldc.r4 9.
	IL_0066:  newobj instance void class [System.Drawing]System.Drawing.Font::'.ctor'(string, float32)
	IL_006b:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Font(class [System.Drawing]System.Drawing.Font)
	IL_0070:  ldarg.0 
	IL_0071:  newobj instance void class [System.Windows.Forms]System.Windows.Forms.Label::'.ctor'()
	IL_0076:  stfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_007b:  ldarg.0 
	IL_007c:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_0081:  ldstr bytearray (
	c6 51 07 59 89 5b c5 88 26 20 01 )               // .Q.Y.[..& .
	
	IL_0086:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Text(string)
	IL_008b:  ldarg.0 
	IL_008c:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_0091:  ldc.i4.s 0x16
	IL_0093:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Left(int32)
	IL_0098:  ldarg.0 
	IL_0099:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_009e:  ldc.i4.s 0x18
	IL_00a0:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Top(int32)
	IL_00a5:  ldarg.0 
	IL_00a6:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_00ab:  ldc.i4 436
	IL_00b0:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Width(int32)
	IL_00b5:  ldarg.0 
	IL_00b6:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_00bb:  ldc.i4.s 0x1a
	IL_00bd:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Height(int32)
	IL_00c2:  ldarg.0 
	IL_00c3:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_00c8:  ldstr "Microsoft YaHei UI"
	IL_00cd:  ldc.r4 9.5
	IL_00d2:  newobj instance void class [System.Drawing]System.Drawing.Font::'.ctor'(string, float32)
	IL_00d7:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Font(class [System.Drawing]System.Drawing.Font)
	IL_00dc:  ldarg.0 
	IL_00dd:  newobj instance void class [System.Windows.Forms]System.Windows.Forms.ProgressBar::'.ctor'()
	IL_00e2:  stfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_00e7:  ldarg.0 
	IL_00e8:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_00ed:  ldc.i4.s 0x16
	IL_00ef:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Left(int32)
	IL_00f4:  ldarg.0 
	IL_00f5:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_00fa:  ldc.i4.s 0x40
	IL_00fc:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Top(int32)
	IL_0101:  ldarg.0 
	IL_0102:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_0107:  ldc.i4 436
	IL_010c:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Width(int32)
	IL_0111:  ldarg.0 
	IL_0112:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_0117:  ldc.i4.s 0x14
	IL_0119:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Height(int32)
	IL_011e:  ldarg.0 
	IL_011f:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_0124:  ldc.i4.0 
	IL_0125:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.ProgressBar::set_Minimum(int32)
	IL_012a:  ldarg.0 
	IL_012b:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_0130:  ldc.i4.s 0x64
	IL_0132:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.ProgressBar::set_Maximum(int32)
	IL_0137:  ldarg.0 
	IL_0138:  call instance class [System.Windows.Forms]System.Windows.Forms.Control/ControlCollection class [System.Windows.Forms]System.Windows.Forms.Control::get_Controls()
	IL_013d:  ldarg.0 
	IL_013e:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_0143:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control/ControlCollection::Add(class [System.Windows.Forms]System.Windows.Forms.Control)
	IL_0148:  ldarg.0 
	IL_0149:  call instance class [System.Windows.Forms]System.Windows.Forms.Control/ControlCollection class [System.Windows.Forms]System.Windows.Forms.Control::get_Controls()
	IL_014e:  ldarg.0 
	IL_014f:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_0154:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control/ControlCollection::Add(class [System.Windows.Forms]System.Windows.Forms.Control)
	IL_0159:  ret 
    } // end of method Form1::.ctor

    // method line 14
    .method family virtual hidebysig 
           instance default void OnShown (class [mscorlib]System.EventArgs e)  cil managed 
    {
        // Method begins at RVA 0x22c8
	// Code size 39 (0x27)
	.maxstack 2
	.locals init (
		class [mscorlib]System.Threading.Thread	V_0)
	IL_0000:  ldarg.0 
	IL_0001:  ldarg.1 
	IL_0002:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::OnShown(class [mscorlib]System.EventArgs)
	IL_0007:  ldarg.0 
	IL_0008:  ldftn instance void class JJSetup.Form1::DoInstall()
	IL_000e:  newobj instance void class [mscorlib]System.Threading.ThreadStart::'.ctor'(object, native int)
	IL_0013:  newobj instance void class [mscorlib]System.Threading.Thread::'.ctor'(class [mscorlib]System.Threading.ThreadStart)
	IL_0018:  stloc.0 
	IL_0019:  ldloc.0 
	IL_001a:  ldc.i4.1 
	IL_001b:  callvirt instance void class [mscorlib]System.Threading.Thread::set_IsBackground(bool)
	IL_0020:  ldloc.0 
	IL_0021:  callvirt instance void class [mscorlib]System.Threading.Thread::Start()
	IL_0026:  ret 
    } // end of method Form1::OnShown

    // method line 15
    .method private hidebysig 
           instance default void SetText (string s)  cil managed 
    {
        // Method begins at RVA 0x231c
	// Code size 52 (0x34)
	.maxstack 3
	.locals init (
		class [System.Windows.Forms]System.Windows.Forms.MethodInvoker	V_0,
		class JJSetup.Form1/'<>c__DisplayClass2'	V_1)
	IL_0000:  ldnull 
	IL_0001:  stloc.0 
	IL_0002:  newobj instance void class JJSetup.Form1/'<>c__DisplayClass2'::'.ctor'()
	IL_0007:  stloc.1 
	IL_0008:  ldloc.1 
	IL_0009:  ldarg.1 
	IL_000a:  stfld string JJSetup.Form1/'<>c__DisplayClass2'::s
	IL_000f:  ldloc.1 
	IL_0010:  ldarg.0 
	IL_0011:  stfld class JJSetup.Form1 JJSetup.Form1/'<>c__DisplayClass2'::'<>4__this'
	.try { // 0
	  IL_0016:  ldarg.0 
	  IL_0017:  ldloc.0 
	  IL_0018:  brtrue.s IL_0027

	  IL_001a:  ldloc.1 
	  IL_001b:  ldftn instance void class JJSetup.Form1/'<>c__DisplayClass2'::'<SetText>b__0'()
	  IL_0021:  newobj instance void class [System.Windows.Forms]System.Windows.Forms.MethodInvoker::'.ctor'(object, native int)
	  IL_0026:  stloc.0 
	  IL_0027:  ldloc.0 
	  IL_0028:  call instance class [mscorlib]System.IAsyncResult class [System.Windows.Forms]System.Windows.Forms.Control::BeginInvoke(class [mscorlib]System.Delegate)
	  IL_002d:  pop 
	  IL_002e:  leave.s IL_0033

	} // end .try 0
	catch class [mscorlib]System.Object { // 0
	  IL_0030:  pop 
	  IL_0031:  leave.s IL_0033

	} // end handler 0
	IL_0033:  ret 
    } // end of method Form1::SetText

    // method line 16
    .method private hidebysig 
           instance default void SetProgress (int32 v)  cil managed 
    {
        // Method begins at RVA 0x239c
	// Code size 52 (0x34)
	.maxstack 3
	.locals init (
		class [System.Windows.Forms]System.Windows.Forms.MethodInvoker	V_0,
		class JJSetup.Form1/'<>c__DisplayClass6'	V_1)
	IL_0000:  ldnull 
	IL_0001:  stloc.0 
	IL_0002:  newobj instance void class JJSetup.Form1/'<>c__DisplayClass6'::'.ctor'()
	IL_0007:  stloc.1 
	IL_0008:  ldloc.1 
	IL_0009:  ldarg.1 
	IL_000a:  stfld int32 JJSetup.Form1/'<>c__DisplayClass6'::v
	IL_000f:  ldloc.1 
	IL_0010:  ldarg.0 
	IL_0011:  stfld class JJSetup.Form1 JJSetup.Form1/'<>c__DisplayClass6'::'<>4__this'
	.try { // 0
	  IL_0016:  ldarg.0 
	  IL_0017:  ldloc.0 
	  IL_0018:  brtrue.s IL_0027

	  IL_001a:  ldloc.1 
	  IL_001b:  ldftn instance void class JJSetup.Form1/'<>c__DisplayClass6'::'<SetProgress>b__4'()
	  IL_0021:  newobj instance void class [System.Windows.Forms]System.Windows.Forms.MethodInvoker::'.ctor'(object, native int)
	  IL_0026:  stloc.0 
	  IL_0027:  ldloc.0 
	  IL_0028:  call instance class [mscorlib]System.IAsyncResult class [System.Windows.Forms]System.Windows.Forms.Control::BeginInvoke(class [mscorlib]System.Delegate)
	  IL_002d:  pop 
	  IL_002e:  leave.s IL_0033

	} // end .try 0
	catch class [mscorlib]System.Object { // 0
	  IL_0030:  pop 
	  IL_0031:  leave.s IL_0033

	} // end handler 0
	IL_0033:  ret 
    } // end of method Form1::SetProgress

    // method line 17
    .method private hidebysig 
           instance default void DoInstall ()  cil managed 
    {
        // Method begins at RVA 0x2438
	// Code size 711 (0x2c7)
	.maxstack 4
	.locals init (
		string	V_0,
		bool	V_1,
		string	V_2,
		int64	V_3,
		class [mscorlib]System.IO.FileStream	V_4,
		unsigned int8[]	V_5,
		int64	V_6,
		int64	V_7,
		class JJSetup.SliceStream	V_8,
		class [System.IO.Compression]System.IO.Compression.ZipArchive	V_9,
		int32	V_10,
		int32	V_11,
		class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry	V_12,
		string	V_13,
		string	V_14,
		string	V_15,
		class [mscorlib]System.Exception	V_16,
		class [System.Windows.Forms]System.Windows.Forms.MethodInvoker	V_17,
		class JJSetup.Form1/'<>c__DisplayClassc'	V_18,
		class [System.Windows.Forms]System.Windows.Forms.MethodInvoker	V_19,
		valuetype [mscorlib]System.Guid	V_20,
		class [mscorlib]System.Collections.Generic.IEnumerator`1<class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry>	V_21)
	IL_0000:  ldnull 
	IL_0001:  stloc.s 19
	.try { // 6
	  IL_0003:  ldarg.0 
	  IL_0004:  ldstr bytearray (
	63 6b 28 57 05 6e 06 74 e7 65 48 72 2c 67 26 20  // ck(W.n.t.eHr,g& 
	01 )                                             // .
	
	  IL_0009:  call instance void class JJSetup.Form1::SetText(string)
	  IL_000e:  ldarg.0 
	  IL_000f:  call instance void class JJSetup.Form1::KillRunning()
	  IL_0014:  call string class [mscorlib]System.IO.Path::GetTempPath()
	  IL_0019:  ldstr "jj_backup_"
	  IL_001e:  call valuetype [mscorlib]System.Guid valuetype [mscorlib]System.Guid::NewGuid()
	  IL_0023:  stloc.s 20
	  IL_0025:  ldloca.s 20
	  IL_0027:  ldstr "N"
	  IL_002c:  call instance string valuetype [mscorlib]System.Guid::ToString(string)
	  IL_0031:  call string string::Concat(string, string)
	  IL_0036:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	  IL_003b:  stloc.0 
	  IL_003c:  ldarg.0 
	  IL_003d:  ldloc.0 
	  IL_003e:  call instance bool class JJSetup.Form1::BackupExisting(string)
	  IL_0043:  stloc.1 
	  .try { // 0
	    IL_0044:  ldarg.0 
	    IL_0045:  ldfld string JJSetup.Form1::target
	    IL_004a:  call bool class [mscorlib]System.IO.Directory::Exists(string)
	    IL_004f:  brfalse.s IL_005d

	    IL_0051:  ldarg.0 
	    IL_0052:  ldfld string JJSetup.Form1::target
	    IL_0057:  ldc.i4.1 
	    IL_0058:  call void class [mscorlib]System.IO.Directory::Delete(string, bool)
	    IL_005d:  leave.s IL_0062

	  } // end .try 0
	  catch class [mscorlib]System.Object { // 0
	    IL_005f:  pop 
	    IL_0060:  leave.s IL_0062

	  } // end handler 0
	  IL_0062:  ldarg.0 
	  IL_0063:  ldfld string JJSetup.Form1::target
	  IL_0068:  call class [mscorlib]System.IO.DirectoryInfo class [mscorlib]System.IO.Directory::CreateDirectory(string)
	  IL_006d:  pop 
	  IL_006e:  call class [mscorlib]System.Reflection.Assembly class [mscorlib]System.Reflection.Assembly::GetExecutingAssembly()
	  IL_0073:  callvirt instance string class [mscorlib]System.Reflection.Assembly::get_Location()
	  IL_0078:  stloc.2 
	  IL_0079:  ldloc.2 
	  IL_007a:  newobj instance void class [mscorlib]System.IO.FileInfo::'.ctor'(string)
	  IL_007f:  call instance int64 class [mscorlib]System.IO.FileInfo::get_Length()
	  IL_0084:  stloc.3 
	  IL_0085:  ldloc.2 
	  IL_0086:  ldc.i4.3 
	  IL_0087:  ldc.i4.1 
	  IL_0088:  ldc.i4.1 
	  IL_0089:  newobj instance void class [mscorlib]System.IO.FileStream::'.ctor'(string, valuetype [mscorlib]System.IO.FileMode, valuetype [mscorlib]System.IO.FileAccess, valuetype [mscorlib]System.IO.FileShare)
	  IL_008e:  stloc.s 4
	  .try { // 3
	    IL_0090:  ldloc.s 4
	    IL_0092:  ldc.i4.s 0xfffffff8
	    IL_0094:  conv.i8 
	    IL_0095:  ldc.i4.2 
	    IL_0096:  callvirt instance int64 class [mscorlib]System.IO.Stream::Seek(int64, valuetype [mscorlib]System.IO.SeekOrigin)
	    IL_009b:  pop 
	    IL_009c:  ldc.i4.8 
	    IL_009d:  newarr [mscorlib]System.Byte
	    IL_00a2:  stloc.s 5
	    IL_00a4:  ldloc.s 4
	    IL_00a6:  ldloc.s 5
	    IL_00a8:  ldc.i4.0 
	    IL_00a9:  ldc.i4.8 
	    IL_00aa:  callvirt instance int32 class [mscorlib]System.IO.Stream::Read(unsigned int8[], int32, int32)
	    IL_00af:  pop 
	    IL_00b0:  ldloc.s 5
	    IL_00b2:  ldc.i4.0 
	    IL_00b3:  call int64 class [mscorlib]System.BitConverter::ToInt64(unsigned int8[], int32)
	    IL_00b8:  stloc.s 6
	    IL_00ba:  ldloc.3 
	    IL_00bb:  ldc.i4.8 
	    IL_00bc:  conv.i8 
	    IL_00bd:  sub 
	    IL_00be:  ldloc.s 6
	    IL_00c0:  sub 
	    IL_00c1:  stloc.s 7
	    IL_00c3:  ldloc.s 6
	    IL_00c5:  ldc.i4.0 
	    IL_00c6:  conv.i8 
	    IL_00c7:  ble.s IL_00cf

	    IL_00c9:  ldloc.s 7
	    IL_00cb:  ldc.i4.0 
	    IL_00cc:  conv.i8 
	    IL_00cd:  bgt.s IL_00da

	    IL_00cf:  ldstr bytearray (
	89 5b c5 88 05 53 70 65 6e 63 5f 63 4f 57 01 )   // .[...Spenc_cOW.
	
	    IL_00d4:  newobj instance void class [mscorlib]System.Exception::'.ctor'(string)
	    IL_00d9:  throw 
	    IL_00da:  ldloc.s 4
	    IL_00dc:  ldloc.s 7
	    IL_00de:  ldloc.s 6
	    IL_00e0:  newobj instance void class JJSetup.SliceStream::'.ctor'(class [mscorlib]System.IO.Stream, int64, int64)
	    IL_00e5:  stloc.s 8
	    IL_00e7:  ldloc.s 8
	    IL_00e9:  ldc.i4.0 
	    IL_00ea:  newobj instance void class [System.IO.Compression]System.IO.Compression.ZipArchive::'.ctor'(class [mscorlib]System.IO.Stream, valuetype [System.IO.Compression]System.IO.Compression.ZipArchiveMode)
	    IL_00ef:  stloc.s 9
	    .try { // 2
	      IL_00f1:  ldloc.s 9
	      IL_00f3:  callvirt instance class [mscorlib]System.Collections.ObjectModel.ReadOnlyCollection`1<class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry> class [System.IO.Compression]System.IO.Compression.ZipArchive::get_Entries()
	      IL_00f8:  callvirt instance int32 class [mscorlib]System.Collections.ObjectModel.ReadOnlyCollection`1<class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry>::get_Count()
	      IL_00fd:  stloc.s 10
	      IL_00ff:  ldc.i4.0 
	      IL_0100:  stloc.s 11
	      IL_0102:  ldloc.s 9
	      IL_0104:  callvirt instance class [mscorlib]System.Collections.ObjectModel.ReadOnlyCollection`1<class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry> class [System.IO.Compression]System.IO.Compression.ZipArchive::get_Entries()
	      IL_0109:  callvirt instance class [mscorlib]System.Collections.Generic.IEnumerator`1<!0> class [mscorlib]System.Collections.ObjectModel.ReadOnlyCollection`1<class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry>::GetEnumerator()
	      IL_010e:  stloc.s 21
	      .try { // 1
	        IL_0110:  br IL_01c5

	        IL_0115:  ldloc.s 21
	        IL_0117:  callvirt instance !0 class [mscorlib]System.Collections.Generic.IEnumerator`1<class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry>::get_Current()
	        IL_011c:  stloc.s 12
	        IL_011e:  ldloc.s 12
	        IL_0120:  callvirt instance string class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry::get_FullName()
	        IL_0125:  ldc.i4.s 0x2f
	        IL_0127:  ldc.i4.s 0x5c
	        IL_0129:  callvirt instance string string::Replace(char, char)
	        IL_012e:  stloc.s 13
	        IL_0130:  ldarg.0 
	        IL_0131:  ldfld string JJSetup.Form1::target
	        IL_0136:  ldloc.s 13
	        IL_0138:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	        IL_013d:  stloc.s 14
	        IL_013f:  ldloc.s 12
	        IL_0141:  callvirt instance string class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry::get_Name()
	        IL_0146:  call bool string::IsNullOrEmpty(string)
	        IL_014b:  brfalse.s IL_0157

	        IL_014d:  ldloc.s 14
	        IL_014f:  call class [mscorlib]System.IO.DirectoryInfo class [mscorlib]System.IO.Directory::CreateDirectory(string)
	        IL_0154:  pop 
	        IL_0155:  br.s IL_017b

	        IL_0157:  ldloc.s 14
	        IL_0159:  call string class [mscorlib]System.IO.Path::GetDirectoryName(string)
	        IL_015e:  stloc.s 15
	        IL_0160:  ldloc.s 15
	        IL_0162:  call bool string::IsNullOrEmpty(string)
	        IL_0167:  brtrue.s IL_0171

	        IL_0169:  ldloc.s 15
	        IL_016b:  call class [mscorlib]System.IO.DirectoryInfo class [mscorlib]System.IO.Directory::CreateDirectory(string)
	        IL_0170:  pop 
	        IL_0171:  ldloc.s 12
	        IL_0173:  ldloc.s 14
	        IL_0175:  ldc.i4.1 
	        IL_0176:  call void class [System.IO.Compression.FileSystem]System.IO.Compression.ZipFileExtensions::ExtractToFile(class [System.IO.Compression]System.IO.Compression.ZipArchiveEntry, string, bool)
	        IL_017b:  ldloc.s 11
	        IL_017d:  ldc.i4.1 
	        IL_017e:  add 
	        IL_017f:  stloc.s 11
	        IL_0181:  ldloc.s 11
	        IL_0183:  ldc.i4.s 0x19
	        IL_0185:  rem 
	        IL_0186:  brfalse.s IL_018e

	        IL_0188:  ldloc.s 11
	        IL_018a:  ldloc.s 10
	        IL_018c:  bne.un.s IL_01c5

	        IL_018e:  ldarg.0 
	        IL_018f:  ldloc.s 11
	        IL_0191:  conv.i8 
	        IL_0192:  ldc.i4.s 0x5e
	        IL_0194:  conv.i8 
	        IL_0195:  mul 
	        IL_0196:  ldloc.s 10
	        IL_0198:  conv.i8 
	        IL_0199:  div 
	        IL_019a:  conv.i4 
	        IL_019b:  call instance void class JJSetup.Form1::SetProgress(int32)
	        IL_01a0:  ldarg.0 
	        IL_01a1:  ldstr bytearray (
	63 6b 28 57 89 5b c5 88 26 20 20 00 01 )         // ck(W.[..&  ..
	
	        IL_01a6:  ldloc.s 11
	        IL_01a8:  conv.i8 
	        IL_01a9:  ldc.i4.s 0x64
	        IL_01ab:  conv.i8 
	        IL_01ac:  mul 
	        IL_01ad:  ldloc.s 10
	        IL_01af:  conv.i8 
	        IL_01b0:  div 
	        IL_01b1:  box [mscorlib]System.Int64
	        IL_01b6:  ldstr "%"
	        IL_01bb:  call string string::Concat(object, object, object)
	        IL_01c0:  call instance void class JJSetup.Form1::SetText(string)
	        IL_01c5:  ldloc.s 21
	        IL_01c7:  callvirt instance bool class [mscorlib]System.Collections.IEnumerator::MoveNext()
	        IL_01cc:  brtrue IL_0115

	        IL_01d1:  leave.s IL_01df

	      } // end .try 1
	      finally  { // 1
	        IL_01d3:  ldloc.s 21
	        IL_01d5:  brfalse.s IL_01de

	        IL_01d7:  ldloc.s 21
	        IL_01d9:  callvirt instance void class [mscorlib]System.IDisposable::Dispose()
	        IL_01de:  endfinally 
	      } // end handler 1
	      IL_01df:  leave.s IL_01ed

	    } // end .try 2
	    finally  { // 2
	      IL_01e1:  ldloc.s 9
	      IL_01e3:  brfalse.s IL_01ec

	      IL_01e5:  ldloc.s 9
	      IL_01e7:  callvirt instance void class [mscorlib]System.IDisposable::Dispose()
	      IL_01ec:  endfinally 
	    } // end handler 2
	    IL_01ed:  leave.s IL_01fb

	  } // end .try 3
	  finally  { // 3
	    IL_01ef:  ldloc.s 4
	    IL_01f1:  brfalse.s IL_01fa

	    IL_01f3:  ldloc.s 4
	    IL_01f5:  callvirt instance void class [mscorlib]System.IDisposable::Dispose()
	    IL_01fa:  endfinally 
	  } // end handler 3
	  IL_01fb:  ldarg.0 
	  IL_01fc:  ldc.i4.s 0x60
	  IL_01fe:  call instance void class JJSetup.Form1::SetProgress(int32)
	  IL_0203:  ldarg.0 
	  IL_0204:  ldstr bytearray (
	63 6b 28 57 d8 8f 9f 53 2a 4e ba 4e 70 65 6e 63  // ck(W...S*N.Npenc
	26 20 01 )                                       // & .
	
	  IL_0209:  call instance void class JJSetup.Form1::SetText(string)
	  IL_020e:  ldloc.1 
	  IL_020f:  brfalse.s IL_0218

	  IL_0211:  ldarg.0 
	  IL_0212:  ldloc.0 
	  IL_0213:  call instance void class JJSetup.Form1::RestoreBackup(string)
	  IL_0218:  ldarg.0 
	  IL_0219:  ldc.i4.s 0x61
	  IL_021b:  call instance void class JJSetup.Form1::SetProgress(int32)
	  IL_0220:  ldarg.0 
	  IL_0221:  ldstr bytearray (
	63 6b 28 57 1b 52 fa 5e 4c 68 62 97 eb 5f 77 63  // ck(W.R.^Lhb.._wc
	b9 65 0f 5f 26 20 01 )                           // .e._& .
	
	  IL_0226:  call instance void class JJSetup.Form1::SetText(string)
	  IL_022b:  ldarg.0 
	  IL_022c:  ldfld bool JJSetup.Form1::testMode
	  IL_0231:  brtrue.s IL_0239

	  IL_0233:  ldarg.0 
	  IL_0234:  call instance void class JJSetup.Form1::MakeShortcut()
	  IL_0239:  ldarg.0 
	  IL_023a:  ldc.i4.s 0x64
	  IL_023c:  call instance void class JJSetup.Form1::SetProgress(int32)
	  IL_0241:  ldarg.0 
	  IL_0242:  ldstr bytearray (
	89 5b c5 88 8c 5b 10 62 01 ff 01 )               // .[...[.b...
	
	  IL_0247:  call instance void class JJSetup.Form1::SetText(string)
	  IL_024c:  ldarg.0 
	  IL_024d:  ldc.i4.1 
	  IL_024e:  stfld bool JJSetup.Form1::ok
	  IL_0253:  ldc.i4 700
	  IL_0258:  call void class [mscorlib]System.Threading.Thread::Sleep(int32)
	  .try { // 4
	    IL_025d:  ldarg.0 
	    IL_025e:  ldloc.s 19
	    IL_0260:  brtrue.s IL_0270

	    IL_0262:  ldarg.0 
	    IL_0263:  ldftn instance void class JJSetup.Form1::'<DoInstall>b__8'()
	    IL_0269:  newobj instance void class [System.Windows.Forms]System.Windows.Forms.MethodInvoker::'.ctor'(object, native int)
	    IL_026e:  stloc.s 19
	    IL_0270:  ldloc.s 19
	    IL_0272:  call instance class [mscorlib]System.IAsyncResult class [System.Windows.Forms]System.Windows.Forms.Control::BeginInvoke(class [mscorlib]System.Delegate)
	    IL_0277:  pop 
	    IL_0278:  leave.s IL_027d

	  } // end .try 4
	  catch class [mscorlib]System.Object { // 4
	    IL_027a:  pop 
	    IL_027b:  leave.s IL_027d

	  } // end handler 4
	  IL_027d:  leave.s IL_02c6

	} // end .try 6
	catch class [mscorlib]System.Exception { // 6
	  IL_027f:  stloc.s 16
	  IL_0281:  ldnull 
	  IL_0282:  stloc.s 17
	  IL_0284:  newobj instance void class JJSetup.Form1/'<>c__DisplayClassc'::'.ctor'()
	  IL_0289:  stloc.s 18
	  IL_028b:  ldloc.s 18
	  IL_028d:  ldloc.s 16
	  IL_028f:  stfld class [mscorlib]System.Exception JJSetup.Form1/'<>c__DisplayClassc'::ex
	  IL_0294:  ldloc.s 18
	  IL_0296:  ldarg.0 
	  IL_0297:  stfld class JJSetup.Form1 JJSetup.Form1/'<>c__DisplayClassc'::'<>4__this'
	  IL_029c:  ldarg.0 
	  IL_029d:  ldc.i4.0 
	  IL_029e:  stfld bool JJSetup.Form1::ok
	  .try { // 5
	    IL_02a3:  ldarg.0 
	    IL_02a4:  ldloc.s 17
	    IL_02a6:  brtrue.s IL_02b7

	    IL_02a8:  ldloc.s 18
	    IL_02aa:  ldftn instance void class JJSetup.Form1/'<>c__DisplayClassc'::'<DoInstall>b__9'()
	    IL_02b0:  newobj instance void class [System.Windows.Forms]System.Windows.Forms.MethodInvoker::'.ctor'(object, native int)
	    IL_02b5:  stloc.s 17
	    IL_02b7:  ldloc.s 17
	    IL_02b9:  call instance class [mscorlib]System.IAsyncResult class [System.Windows.Forms]System.Windows.Forms.Control::BeginInvoke(class [mscorlib]System.Delegate)
	    IL_02be:  pop 
	    IL_02bf:  leave.s IL_02c4

	  } // end .try 5
	  catch class [mscorlib]System.Object { // 5
	    IL_02c1:  pop 
	    IL_02c2:  leave.s IL_02c4

	  } // end handler 5
	  IL_02c4:  leave.s IL_02c6

	} // end handler 6
	IL_02c6:  ret 
    } // end of method Form1::DoInstall

    // method line 18
    .method private hidebysig 
           instance default bool BackupExisting (string backup)  cil managed 
    {
        // Method begins at RVA 0x27b8
	// Code size 127 (0x7f)
	.maxstack 3
	.locals init (
		bool	V_0,
		string	V_1,
		string	V_2,
		string	V_3,
		bool	V_4,
		string[]	V_5,
		int32	V_6)
	IL_0000:  ldc.i4.0 
	IL_0001:  stloc.0 
	.try { // 0
	  IL_0002:  ldarg.0 
	  IL_0003:  ldfld string JJSetup.Form1::target
	  IL_0008:  call bool class [mscorlib]System.IO.Directory::Exists(string)
	  IL_000d:  brtrue.s IL_0014

	  IL_000f:  ldc.i4.0 
	  IL_0010:  stloc.s 4
	  IL_0012:  leave.s IL_007c

	  IL_0014:  ldarg.1 
	  IL_0015:  call class [mscorlib]System.IO.DirectoryInfo class [mscorlib]System.IO.Directory::CreateDirectory(string)
	  IL_001a:  pop 
	  IL_001b:  ldsfld string[] JJSetup.Form1::PreserveItems
	  IL_0020:  stloc.s 5
	  IL_0022:  ldc.i4.0 
	  IL_0023:  stloc.s 6
	  IL_0025:  br.s IL_006d

	  IL_0027:  ldloc.s 5
	  IL_0029:  ldloc.s 6
	  IL_002b:  ldelem.ref 
	  IL_002c:  stloc.1 
	  IL_002d:  ldarg.0 
	  IL_002e:  ldfld string JJSetup.Form1::target
	  IL_0033:  ldloc.1 
	  IL_0034:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	  IL_0039:  stloc.2 
	  IL_003a:  ldarg.1 
	  IL_003b:  ldloc.1 
	  IL_003c:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	  IL_0041:  stloc.3 
	  IL_0042:  ldloc.2 
	  IL_0043:  call bool class [mscorlib]System.IO.Directory::Exists(string)
	  IL_0048:  brfalse.s IL_0055

	  IL_004a:  ldloc.2 
	  IL_004b:  ldloc.3 
	  IL_004c:  call void class JJSetup.Form1::CopyDir(string, string)
	  IL_0051:  ldc.i4.1 
	  IL_0052:  stloc.0 
	  IL_0053:  br.s IL_0067

	  IL_0055:  ldloc.2 
	  IL_0056:  call bool class [mscorlib]System.IO.File::Exists(string)
	  IL_005b:  brfalse.s IL_0067

	  IL_005d:  ldloc.2 
	  IL_005e:  ldloc.3 
	  IL_005f:  ldc.i4.1 
	  IL_0060:  call void class [mscorlib]System.IO.File::Copy(string, string, bool)
	  IL_0065:  ldc.i4.1 
	  IL_0066:  stloc.0 
	  IL_0067:  ldloc.s 6
	  IL_0069:  ldc.i4.1 
	  IL_006a:  add 
	  IL_006b:  stloc.s 6
	  IL_006d:  ldloc.s 6
	  IL_006f:  ldloc.s 5
	  IL_0071:  ldlen 
	  IL_0072:  conv.i4 
	  IL_0073:  blt.s IL_0027

	  IL_0075:  leave.s IL_007a

	} // end .try 0
	catch class [mscorlib]System.Object { // 0
	  IL_0077:  pop 
	  IL_0078:  leave.s IL_007a

	} // end handler 0
	IL_007a:  ldloc.0 
	IL_007b:  ret 
	IL_007c:  ldloc.s 4
	IL_007e:  ret 
    } // end of method Form1::BackupExisting

    // method line 19
    .method private hidebysig 
           instance default void RestoreBackup (string backup)  cil managed 
    {
        // Method begins at RVA 0x2854
	// Code size 104 (0x68)
	.maxstack 3
	.locals init (
		string	V_0,
		string	V_1,
		string	V_2,
		string[]	V_3,
		int32	V_4)
	.try { // 2
	  .try { // 0
	    IL_0000:  ldsfld string[] JJSetup.Form1::PreserveItems
	    IL_0005:  stloc.3 
	    IL_0006:  ldc.i4.0 
	    IL_0007:  stloc.s 4
	    IL_0009:  br.s IL_004c

	    IL_000b:  ldloc.3 
	    IL_000c:  ldloc.s 4
	    IL_000e:  ldelem.ref 
	    IL_000f:  stloc.0 
	    IL_0010:  ldarg.1 
	    IL_0011:  ldloc.0 
	    IL_0012:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	    IL_0017:  stloc.1 
	    IL_0018:  ldarg.0 
	    IL_0019:  ldfld string JJSetup.Form1::target
	    IL_001e:  ldloc.0 
	    IL_001f:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	    IL_0024:  stloc.2 
	    IL_0025:  ldloc.1 
	    IL_0026:  call bool class [mscorlib]System.IO.Directory::Exists(string)
	    IL_002b:  brfalse.s IL_0036

	    IL_002d:  ldloc.1 
	    IL_002e:  ldloc.2 
	    IL_002f:  call void class JJSetup.Form1::CopyDir(string, string)
	    IL_0034:  br.s IL_0046

	    IL_0036:  ldloc.1 
	    IL_0037:  call bool class [mscorlib]System.IO.File::Exists(string)
	    IL_003c:  brfalse.s IL_0046

	    IL_003e:  ldloc.1 
	    IL_003f:  ldloc.2 
	    IL_0040:  ldc.i4.1 
	    IL_0041:  call void class [mscorlib]System.IO.File::Copy(string, string, bool)
	    IL_0046:  ldloc.s 4
	    IL_0048:  ldc.i4.1 
	    IL_0049:  add 
	    IL_004a:  stloc.s 4
	    IL_004c:  ldloc.s 4
	    IL_004e:  ldloc.3 
	    IL_004f:  ldlen 
	    IL_0050:  conv.i4 
	    IL_0051:  blt.s IL_000b

	    IL_0053:  leave.s IL_0058

	  } // end .try 0
	  catch class [mscorlib]System.Object { // 0
	    IL_0055:  pop 
	    IL_0056:  leave.s IL_0058

	  } // end handler 0
	  IL_0058:  leave.s IL_0067

	} // end .try 2
	finally  { // 2
	  .try { // 1
	    IL_005a:  ldarg.1 
	    IL_005b:  ldc.i4.1 
	    IL_005c:  call void class [mscorlib]System.IO.Directory::Delete(string, bool)
	    IL_0061:  leave.s IL_0066

	  } // end .try 1
	  catch class [mscorlib]System.Object { // 1
	    IL_0063:  pop 
	    IL_0064:  leave.s IL_0066

	  } // end handler 1
	  IL_0066:  endfinally 
	} // end handler 2
	IL_0067:  ret 
    } // end of method Form1::RestoreBackup

    // method line 20
    .method private static hidebysig 
           default void CopyDir (string src, string dst)  cil managed 
    {
        // Method begins at RVA 0x28f0
	// Code size 103 (0x67)
	.maxstack 3
	.locals init (
		string	V_0,
		string	V_1,
		string[]	V_2,
		int32	V_3,
		string[]	V_4,
		int32	V_5)
	IL_0000:  ldarg.1 
	IL_0001:  call class [mscorlib]System.IO.DirectoryInfo class [mscorlib]System.IO.Directory::CreateDirectory(string)
	IL_0006:  pop 
	IL_0007:  ldarg.0 
	IL_0008:  call string[] class [mscorlib]System.IO.Directory::GetFiles(string)
	IL_000d:  stloc.2 
	IL_000e:  ldc.i4.0 
	IL_000f:  stloc.3 
	IL_0010:  br.s IL_002d

	IL_0012:  ldloc.2 
	IL_0013:  ldloc.3 
	IL_0014:  ldelem.ref 
	IL_0015:  stloc.0 
	IL_0016:  ldloc.0 
	IL_0017:  ldarg.1 
	IL_0018:  ldloc.0 
	IL_0019:  call string class [mscorlib]System.IO.Path::GetFileName(string)
	IL_001e:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	IL_0023:  ldc.i4.1 
	IL_0024:  call void class [mscorlib]System.IO.File::Copy(string, string, bool)
	IL_0029:  ldloc.3 
	IL_002a:  ldc.i4.1 
	IL_002b:  add 
	IL_002c:  stloc.3 
	IL_002d:  ldloc.3 
	IL_002e:  ldloc.2 
	IL_002f:  ldlen 
	IL_0030:  conv.i4 
	IL_0031:  blt.s IL_0012

	IL_0033:  ldarg.0 
	IL_0034:  call string[] class [mscorlib]System.IO.Directory::GetDirectories(string)
	IL_0039:  stloc.s 4
	IL_003b:  ldc.i4.0 
	IL_003c:  stloc.s 5
	IL_003e:  br.s IL_005e

	IL_0040:  ldloc.s 4
	IL_0042:  ldloc.s 5
	IL_0044:  ldelem.ref 
	IL_0045:  stloc.1 
	IL_0046:  ldloc.1 
	IL_0047:  ldarg.1 
	IL_0048:  ldloc.1 
	IL_0049:  call string class [mscorlib]System.IO.Path::GetFileName(string)
	IL_004e:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	IL_0053:  call void class JJSetup.Form1::CopyDir(string, string)
	IL_0058:  ldloc.s 5
	IL_005a:  ldc.i4.1 
	IL_005b:  add 
	IL_005c:  stloc.s 5
	IL_005e:  ldloc.s 5
	IL_0060:  ldloc.s 4
	IL_0062:  ldlen 
	IL_0063:  conv.i4 
	IL_0064:  blt.s IL_0040

	IL_0066:  ret 
    } // end of method Form1::CopyDir

    // method line 21
    .method private hidebysig 
           instance default void KillRunning ()  cil managed 
    {
        // Method begins at RVA 0x2964
	// Code size 137 (0x89)
	.maxstack 3
	.locals init (
		string[]	V_0,
		string	V_1,
		class [System]System.Diagnostics.Process	V_2,
		string	V_3,
		string[]	V_4,
		string[]	V_5,
		int32	V_6,
		class [System]System.Diagnostics.Process[]	V_7,
		int32	V_8)
	.try { // 1
	  IL_0000:  ldc.i4.2 
	  IL_0001:  newarr [mscorlib]System.String
	  IL_0006:  stloc.s 4
	  IL_0008:  ldloc.s 4
	  IL_000a:  ldc.i4.0 
	  IL_000b:  ldstr "python"
	  IL_0010:  stelem.ref 
	  IL_0011:  ldloc.s 4
	  IL_0013:  ldc.i4.1 
	  IL_0014:  ldstr "pythonw"
	  IL_0019:  stelem.ref 
	  IL_001a:  ldloc.s 4
	  IL_001c:  stloc.0 
	  IL_001d:  ldloc.0 
	  IL_001e:  stloc.s 5
	  IL_0020:  ldc.i4.0 
	  IL_0021:  stloc.s 6
	  IL_0023:  br.s IL_007b

	  IL_0025:  ldloc.s 5
	  IL_0027:  ldloc.s 6
	  IL_0029:  ldelem.ref 
	  IL_002a:  stloc.1 
	  IL_002b:  ldloc.1 
	  IL_002c:  call class [System]System.Diagnostics.Process[] class [System]System.Diagnostics.Process::GetProcessesByName(string)
	  IL_0031:  stloc.s 7
	  IL_0033:  ldc.i4.0 
	  IL_0034:  stloc.s 8
	  IL_0036:  br.s IL_006d

	  IL_0038:  ldloc.s 7
	  IL_003a:  ldloc.s 8
	  IL_003c:  ldelem.ref 
	  IL_003d:  stloc.2 
	  .try { // 0
	    IL_003e:  ldloc.2 
	    IL_003f:  callvirt instance class [System]System.Diagnostics.ProcessModule class [System]System.Diagnostics.Process::get_MainModule()
	    IL_0044:  callvirt instance string class [System]System.Diagnostics.ProcessModule::get_FileName()
	    IL_0049:  stloc.3 
	    IL_004a:  ldloc.3 
	    IL_004b:  brfalse.s IL_0062

	    IL_004d:  ldloc.3 
	    IL_004e:  ldarg.0 
	    IL_004f:  ldfld string JJSetup.Form1::target
	    IL_0054:  ldc.i4.5 
	    IL_0055:  callvirt instance bool string::StartsWith(string, valuetype [mscorlib]System.StringComparison)
	    IL_005a:  brfalse.s IL_0062

	    IL_005c:  ldloc.2 
	    IL_005d:  callvirt instance void class [System]System.Diagnostics.Process::Kill()
	    IL_0062:  leave.s IL_0067

	  } // end .try 0
	  catch class [mscorlib]System.Object { // 0
	    IL_0064:  pop 
	    IL_0065:  leave.s IL_0067

	  } // end handler 0
	  IL_0067:  ldloc.s 8
	  IL_0069:  ldc.i4.1 
	  IL_006a:  add 
	  IL_006b:  stloc.s 8
	  IL_006d:  ldloc.s 8
	  IL_006f:  ldloc.s 7
	  IL_0071:  ldlen 
	  IL_0072:  conv.i4 
	  IL_0073:  blt.s IL_0038

	  IL_0075:  ldloc.s 6
	  IL_0077:  ldc.i4.1 
	  IL_0078:  add 
	  IL_0079:  stloc.s 6
	  IL_007b:  ldloc.s 6
	  IL_007d:  ldloc.s 5
	  IL_007f:  ldlen 
	  IL_0080:  conv.i4 
	  IL_0081:  blt.s IL_0025

	  IL_0083:  leave.s IL_0088

	} // end .try 1
	catch class [mscorlib]System.Object { // 1
	  IL_0085:  pop 
	  IL_0086:  leave.s IL_0088

	} // end handler 1
	IL_0088:  ret 
    } // end of method Form1::KillRunning

    // method line 22
    .method private hidebysig 
           instance default void MakeShortcut ()  cil managed 
    {
        // Method begins at RVA 0x2a18
	// Code size 647 (0x287)
	.maxstack 8
	.locals init (
		class [mscorlib]System.Type	V_0,
		object	V_1,
		string	V_2,
		object	V_3,
		class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo[]	V_4,
		class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo[]	V_5,
		class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo[]	V_6,
		class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo[]	V_7,
		class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo[]	V_8,
		class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo[]	V_9)
	IL_0000:  ldstr "WScript.Shell"
	IL_0005:  call class [mscorlib]System.Type class [mscorlib]System.Type::GetTypeFromProgID(string)
	IL_000a:  stloc.0 
	IL_000b:  ldloc.0 
	IL_000c:  ldnull 
	IL_000d:  call bool class [mscorlib]System.Type::op_Equality(class [mscorlib]System.Type, class [mscorlib]System.Type)
	IL_0012:  brfalse.s IL_0015

	IL_0014:  ret 
	IL_0015:  ldloc.0 
	IL_0016:  call object class [mscorlib]System.Activator::CreateInstance(class [mscorlib]System.Type)
	IL_001b:  stloc.1 
	IL_001c:  ldc.i4.s 0x10
	IL_001e:  call string class [mscorlib]System.Environment::GetFolderPath(valuetype [mscorlib]System.Environment/SpecialFolder)
	IL_0023:  stloc.2 
	IL_0024:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Sitef'
	IL_0029:  brtrue.s IL_006b

	IL_002b:  ldc.i4.0 
	IL_002c:  ldstr "CreateShortcut"
	IL_0031:  ldnull 
	IL_0032:  ldtoken JJSetup.Form1
	IL_0037:  call class [mscorlib]System.Type class [mscorlib]System.Type::GetTypeFromHandle(valuetype [mscorlib]System.RuntimeTypeHandle)
	IL_003c:  ldc.i4.2 
	IL_003d:  newarr [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo
	IL_0042:  stloc.s 4
	IL_0044:  ldloc.s 4
	IL_0046:  ldc.i4.0 
	IL_0047:  ldc.i4.0 
	IL_0048:  ldnull 
	IL_0049:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_004e:  stelem.ref 
	IL_004f:  ldloc.s 4
	IL_0051:  ldc.i4.1 
	IL_0052:  ldc.i4.1 
	IL_0053:  ldnull 
	IL_0054:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_0059:  stelem.ref 
	IL_005a:  ldloc.s 4
	IL_005c:  call class [System.Core]System.Runtime.CompilerServices.CallSiteBinder class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.Binder::InvokeMember(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpBinderFlags, string, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [mscorlib]System.Type>, class [mscorlib]System.Type, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo>)
	IL_0061:  call class [System.Core]System.Runtime.CompilerServices.CallSite`1<!0> class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>>::Create(class [System.Core]System.Runtime.CompilerServices.CallSiteBinder)
	IL_0066:  stsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Sitef'
	IL_006b:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Sitef'
	IL_0070:  ldfld !0 class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>>::Target
	IL_0075:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Sitef'
	IL_007a:  ldloc.1 
	IL_007b:  ldloc.2 
	IL_007c:  ldstr bytearray (
	ac 4e ac 4e a9 52 4b 62 2e 00 6c 00 6e 00 6b 00  // .N.N.RKb..l.n.k.
	01 )                                             // .
	
	IL_0081:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	IL_0086:  callvirt instance !3 class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>::Invoke(!0, !1, !2)
	IL_008b:  stloc.3 
	IL_008c:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site10'
	IL_0091:  brtrue.s IL_00d2

	IL_0093:  ldc.i4.0 
	IL_0094:  ldstr "TargetPath"
	IL_0099:  ldtoken JJSetup.Form1
	IL_009e:  call class [mscorlib]System.Type class [mscorlib]System.Type::GetTypeFromHandle(valuetype [mscorlib]System.RuntimeTypeHandle)
	IL_00a3:  ldc.i4.2 
	IL_00a4:  newarr [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo
	IL_00a9:  stloc.s 5
	IL_00ab:  ldloc.s 5
	IL_00ad:  ldc.i4.0 
	IL_00ae:  ldc.i4.0 
	IL_00af:  ldnull 
	IL_00b0:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_00b5:  stelem.ref 
	IL_00b6:  ldloc.s 5
	IL_00b8:  ldc.i4.1 
	IL_00b9:  ldc.i4.1 
	IL_00ba:  ldnull 
	IL_00bb:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_00c0:  stelem.ref 
	IL_00c1:  ldloc.s 5
	IL_00c3:  call class [System.Core]System.Runtime.CompilerServices.CallSiteBinder class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.Binder::SetMember(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpBinderFlags, string, class [mscorlib]System.Type, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo>)
	IL_00c8:  call class [System.Core]System.Runtime.CompilerServices.CallSite`1<!0> class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>>::Create(class [System.Core]System.Runtime.CompilerServices.CallSiteBinder)
	IL_00cd:  stsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site10'
	IL_00d2:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site10'
	IL_00d7:  ldfld !0 class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>>::Target
	IL_00dc:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site10'
	IL_00e1:  ldloc.3 
	IL_00e2:  ldarg.0 
	IL_00e3:  ldfld string JJSetup.Form1::target
	IL_00e8:  ldstr bytearray (
	2f 54 a8 52 ac 4e ac 4e a9 52 4b 62 2e 00 76 00  // /T.R.N.N.RKb..v.
	62 00 73 00 01 )                                 // b.s..
	
	IL_00ed:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	IL_00f2:  callvirt instance !3 class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>::Invoke(!0, !1, !2)
	IL_00f7:  pop 
	IL_00f8:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site11'
	IL_00fd:  brtrue.s IL_013e

	IL_00ff:  ldc.i4.0 
	IL_0100:  ldstr "WorkingDirectory"
	IL_0105:  ldtoken JJSetup.Form1
	IL_010a:  call class [mscorlib]System.Type class [mscorlib]System.Type::GetTypeFromHandle(valuetype [mscorlib]System.RuntimeTypeHandle)
	IL_010f:  ldc.i4.2 
	IL_0110:  newarr [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo
	IL_0115:  stloc.s 6
	IL_0117:  ldloc.s 6
	IL_0119:  ldc.i4.0 
	IL_011a:  ldc.i4.0 
	IL_011b:  ldnull 
	IL_011c:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_0121:  stelem.ref 
	IL_0122:  ldloc.s 6
	IL_0124:  ldc.i4.1 
	IL_0125:  ldc.i4.1 
	IL_0126:  ldnull 
	IL_0127:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_012c:  stelem.ref 
	IL_012d:  ldloc.s 6
	IL_012f:  call class [System.Core]System.Runtime.CompilerServices.CallSiteBinder class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.Binder::SetMember(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpBinderFlags, string, class [mscorlib]System.Type, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo>)
	IL_0134:  call class [System.Core]System.Runtime.CompilerServices.CallSite`1<!0> class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>>::Create(class [System.Core]System.Runtime.CompilerServices.CallSiteBinder)
	IL_0139:  stsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site11'
	IL_013e:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site11'
	IL_0143:  ldfld !0 class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>>::Target
	IL_0148:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site11'
	IL_014d:  ldloc.3 
	IL_014e:  ldarg.0 
	IL_014f:  ldfld string JJSetup.Form1::target
	IL_0154:  callvirt instance !3 class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>::Invoke(!0, !1, !2)
	IL_0159:  pop 
	IL_015a:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site12'
	IL_015f:  brtrue.s IL_01a0

	IL_0161:  ldc.i4.0 
	IL_0162:  ldstr "IconLocation"
	IL_0167:  ldtoken JJSetup.Form1
	IL_016c:  call class [mscorlib]System.Type class [mscorlib]System.Type::GetTypeFromHandle(valuetype [mscorlib]System.RuntimeTypeHandle)
	IL_0171:  ldc.i4.2 
	IL_0172:  newarr [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo
	IL_0177:  stloc.s 7
	IL_0179:  ldloc.s 7
	IL_017b:  ldc.i4.0 
	IL_017c:  ldc.i4.0 
	IL_017d:  ldnull 
	IL_017e:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_0183:  stelem.ref 
	IL_0184:  ldloc.s 7
	IL_0186:  ldc.i4.1 
	IL_0187:  ldc.i4.1 
	IL_0188:  ldnull 
	IL_0189:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_018e:  stelem.ref 
	IL_018f:  ldloc.s 7
	IL_0191:  call class [System.Core]System.Runtime.CompilerServices.CallSiteBinder class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.Binder::SetMember(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpBinderFlags, string, class [mscorlib]System.Type, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo>)
	IL_0196:  call class [System.Core]System.Runtime.CompilerServices.CallSite`1<!0> class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>>::Create(class [System.Core]System.Runtime.CompilerServices.CallSiteBinder)
	IL_019b:  stsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site12'
	IL_01a0:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site12'
	IL_01a5:  ldfld !0 class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>>::Target
	IL_01aa:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site12'
	IL_01af:  ldloc.3 
	IL_01b0:  ldarg.0 
	IL_01b1:  ldfld string JJSetup.Form1::target
	IL_01b6:  ldstr "icon.ico"
	IL_01bb:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	IL_01c0:  ldstr ",0"
	IL_01c5:  call string string::Concat(string, string)
	IL_01ca:  callvirt instance !3 class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>::Invoke(!0, !1, !2)
	IL_01cf:  pop 
	IL_01d0:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site13'
	IL_01d5:  brtrue.s IL_0216

	IL_01d7:  ldc.i4.0 
	IL_01d8:  ldstr "Description"
	IL_01dd:  ldtoken JJSetup.Form1
	IL_01e2:  call class [mscorlib]System.Type class [mscorlib]System.Type::GetTypeFromHandle(valuetype [mscorlib]System.RuntimeTypeHandle)
	IL_01e7:  ldc.i4.2 
	IL_01e8:  newarr [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo
	IL_01ed:  stloc.s 8
	IL_01ef:  ldloc.s 8
	IL_01f1:  ldc.i4.0 
	IL_01f2:  ldc.i4.0 
	IL_01f3:  ldnull 
	IL_01f4:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_01f9:  stelem.ref 
	IL_01fa:  ldloc.s 8
	IL_01fc:  ldc.i4.1 
	IL_01fd:  ldc.i4.3 
	IL_01fe:  ldnull 
	IL_01ff:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_0204:  stelem.ref 
	IL_0205:  ldloc.s 8
	IL_0207:  call class [System.Core]System.Runtime.CompilerServices.CallSiteBinder class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.Binder::SetMember(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpBinderFlags, string, class [mscorlib]System.Type, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo>)
	IL_020c:  call class [System.Core]System.Runtime.CompilerServices.CallSite`1<!0> class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>>::Create(class [System.Core]System.Runtime.CompilerServices.CallSiteBinder)
	IL_0211:  stsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site13'
	IL_0216:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site13'
	IL_021b:  ldfld !0 class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>>::Target
	IL_0220:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site13'
	IL_0225:  ldloc.3 
	IL_0226:  ldstr bytearray (
	ac 4e ac 4e a9 52 4b 62 20 00 2d 00 20 00 ae 5f  // .N.N.RKb .-. .._
	e1 4f 2f 00 51 00 51 00 2f 00 01 4f 1a 4e ae 5f  // .O/.Q.Q./..O.N._
	e1 4f ea 81 a8 52 de 56 0d 59 01 )               // .O...R.V.Y.
	
	IL_022b:  callvirt instance !3 class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite, object, string, object>::Invoke(!0, !1, !2)
	IL_0230:  pop 
	IL_0231:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site14'
	IL_0236:  brtrue.s IL_0271

	IL_0238:  ldc.i4 256
	IL_023d:  ldstr "Save"
	IL_0242:  ldnull 
	IL_0243:  ldtoken JJSetup.Form1
	IL_0248:  call class [mscorlib]System.Type class [mscorlib]System.Type::GetTypeFromHandle(valuetype [mscorlib]System.RuntimeTypeHandle)
	IL_024d:  ldc.i4.1 
	IL_024e:  newarr [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo
	IL_0253:  stloc.s 9
	IL_0255:  ldloc.s 9
	IL_0257:  ldc.i4.0 
	IL_0258:  ldc.i4.0 
	IL_0259:  ldnull 
	IL_025a:  call class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo::Create(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfoFlags, string)
	IL_025f:  stelem.ref 
	IL_0260:  ldloc.s 9
	IL_0262:  call class [System.Core]System.Runtime.CompilerServices.CallSiteBinder class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.Binder::InvokeMember(valuetype [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpBinderFlags, string, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [mscorlib]System.Type>, class [mscorlib]System.Type, class [mscorlib]System.Collections.Generic.IEnumerable`1<class [Microsoft.CSharp]Microsoft.CSharp.RuntimeBinder.CSharpArgumentInfo>)
	IL_0267:  call class [System.Core]System.Runtime.CompilerServices.CallSite`1<!0> class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite, object>>::Create(class [System.Core]System.Runtime.CompilerServices.CallSiteBinder)
	IL_026c:  stsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site14'
	IL_0271:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site14'
	IL_0276:  ldfld !0 class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite,object>>::Target
	IL_027b:  ldsfld class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite,object>> JJSetup.Form1/'<MakeShortcut>o__SiteContainere'::'<>p__Site14'
	IL_0280:  ldloc.3 
	IL_0281:  callvirt instance void class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite, object>::Invoke(!0, !1)
	IL_0286:  ret 
    } // end of method Form1::MakeShortcut

    // method line 23
    .method private hidebysig 
           instance default void '<DoInstall>b__8' ()  cil managed 
    {
        .custom instance void class [mscorlib]System.Runtime.CompilerServices.CompilerGeneratedAttribute::'.ctor'() =  (01 00 00 00 ) // ....

        // Method begins at RVA 0x23f4
	// Code size 7 (0x7)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::Close()
	IL_0006:  ret 
    } // end of method Form1::<DoInstall>b__8

    // method line 24
    .method private static hidebysig specialname rtspecialname 
           default void '.cctor' ()  cil managed 
    {
        // Method begins at RVA 0x2cac
	// Code size 54 (0x36)
	.maxstack 3
	.locals init (
		string[]	V_0)
	IL_0000:  ldc.i4.5 
	IL_0001:  newarr [mscorlib]System.String
	IL_0006:  stloc.0 
	IL_0007:  ldloc.0 
	IL_0008:  ldc.i4.0 
	IL_0009:  ldstr "settings.json"
	IL_000e:  stelem.ref 
	IL_000f:  ldloc.0 
	IL_0010:  ldc.i4.1 
	IL_0011:  ldstr "state.json"
	IL_0016:  stelem.ref 
	IL_0017:  ldloc.0 
	IL_0018:  ldc.i4.2 
	IL_0019:  ldstr "wecom_cursors.json"
	IL_001e:  stelem.ref 
	IL_001f:  ldloc.0 
	IL_0020:  ldc.i4.3 
	IL_0021:  ldstr "knowledge"
	IL_0026:  stelem.ref 
	IL_0027:  ldloc.0 
	IL_0028:  ldc.i4.4 
	IL_0029:  ldstr "memory"
	IL_002e:  stelem.ref 
	IL_002f:  ldloc.0 
	IL_0030:  stsfld string[] JJSetup.Form1::PreserveItems
	IL_0035:  ret 
    } // end of method Form1::.cctor

  .class nested private auto ansi sealed beforefieldinit '<>c__DisplayClass2'
  	extends [mscorlib]System.Object
  {
    .custom instance void class [mscorlib]System.Runtime.CompilerServices.CompilerGeneratedAttribute::'.ctor'() =  (01 00 00 00 ) // ....

    .field  public  class JJSetup.Form1 '<>4__this'
    .field  public  string s

    // method line 26
    .method public hidebysig specialname rtspecialname 
           instance default void '.ctor' ()  cil managed 
    {
        // Method begins at RVA 0x22fb
	// Code size 7 (0x7)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  call instance void object::'.ctor'()
	IL_0006:  ret 
    } // end of method <>c__DisplayClass2::.ctor

    // method line 27
    .method public hidebysig 
           instance default void '<SetText>b__0' ()  cil managed 
    {
        // Method begins at RVA 0x2303
	// Code size 23 (0x17)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  ldfld class JJSetup.Form1 JJSetup.Form1/'<>c__DisplayClass2'::'<>4__this'
	IL_0006:  ldfld class [System.Windows.Forms]System.Windows.Forms.Label JJSetup.Form1::lbl
	IL_000b:  ldarg.0 
	IL_000c:  ldfld string JJSetup.Form1/'<>c__DisplayClass2'::s
	IL_0011:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.Control::set_Text(string)
	IL_0016:  ret 
    } // end of method <>c__DisplayClass2::<SetText>b__0

  } // end of class <>c__DisplayClass2

  .class nested private auto ansi sealed beforefieldinit '<>c__DisplayClass6'
  	extends [mscorlib]System.Object
  {
    .custom instance void class [mscorlib]System.Runtime.CompilerServices.CompilerGeneratedAttribute::'.ctor'() =  (01 00 00 00 ) // ....

    .field  public  class JJSetup.Form1 '<>4__this'
    .field  public  int32 v

    // method line 28
    .method public hidebysig specialname rtspecialname 
           instance default void '.ctor' ()  cil managed 
    {
        // Method begins at RVA 0x236c
	// Code size 7 (0x7)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  call instance void object::'.ctor'()
	IL_0006:  ret 
    } // end of method <>c__DisplayClass6::.ctor

    // method line 29
    .method public hidebysig 
           instance default void '<SetProgress>b__4' ()  cil managed 
    {
        // Method begins at RVA 0x2374
	// Code size 36 (0x24)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  ldfld class JJSetup.Form1 JJSetup.Form1/'<>c__DisplayClass6'::'<>4__this'
	IL_0006:  ldfld class [System.Windows.Forms]System.Windows.Forms.ProgressBar JJSetup.Form1::bar
	IL_000b:  ldc.i4.0 
	IL_000c:  ldc.i4.s 0x64
	IL_000e:  ldarg.0 
	IL_000f:  ldfld int32 JJSetup.Form1/'<>c__DisplayClass6'::v
	IL_0014:  call int32 class [mscorlib]System.Math::Min(int32, int32)
	IL_0019:  call int32 class [mscorlib]System.Math::Max(int32, int32)
	IL_001e:  callvirt instance void class [System.Windows.Forms]System.Windows.Forms.ProgressBar::set_Value(int32)
	IL_0023:  ret 
    } // end of method <>c__DisplayClass6::<SetProgress>b__4

  } // end of class <>c__DisplayClass6

  .class nested private auto ansi sealed beforefieldinit '<>c__DisplayClassc'
  	extends [mscorlib]System.Object
  {
    .custom instance void class [mscorlib]System.Runtime.CompilerServices.CompilerGeneratedAttribute::'.ctor'() =  (01 00 00 00 ) // ....

    .field  public  class [mscorlib]System.Exception ex
    .field  public  class JJSetup.Form1 '<>4__this'

    // method line 30
    .method public hidebysig specialname rtspecialname 
           instance default void '.ctor' ()  cil managed 
    {
        // Method begins at RVA 0x23ec
	// Code size 7 (0x7)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  call instance void object::'.ctor'()
	IL_0006:  ret 
    } // end of method <>c__DisplayClassc::.ctor

    // method line 31
    .method public hidebysig 
           instance default void '<DoInstall>b__9' ()  cil managed 
    {
        // Method begins at RVA 0x23fc
	// Code size 58 (0x3a)
	.maxstack 8
	IL_0000:  ldarg.0 
	IL_0001:  ldfld class JJSetup.Form1 JJSetup.Form1/'<>c__DisplayClassc'::'<>4__this'
	IL_0006:  ldstr bytearray (
	89 5b c5 88 31 59 25 8d 1a ff 0d 00 0a 00 01 )   // .[..1Y%........
	
	IL_000b:  ldarg.0 
	IL_000c:  ldfld class [mscorlib]System.Exception JJSetup.Form1/'<>c__DisplayClassc'::ex
	IL_0011:  callvirt instance string class [mscorlib]System.Exception::get_Message()
	IL_0016:  ldstr bytearray (
	0d 00 0a 00 0d 00 0a 00 f7 8b 48 51 28 57 fb 4e  // ..........HQ(W.N
	a1 52 0f 68 00 90 fa 51 63 6b 28 57 d0 8f 4c 88  // .R.h...Qck(W..L.
	84 76 ac 4e ac 4e a9 52 4b 62 0c ff 8d 51 cd 91  // .v.N.N.RKb...Q..
	b0 65 d0 8f 4c 88 89 5b c5 88 05 53 02 30 01 )   // .e..L..[...S.0.
	
	IL_001b:  call string string::Concat(string, string, string)
	IL_0020:  ldstr bytearray (
	ac 4e ac 4e a9 52 4b 62 01 )                     // .N.N.RKb.
	
	IL_0025:  ldc.i4.0 
	IL_0026:  ldc.i4.s 0x10
	IL_0028:  call valuetype [System.Windows.Forms]System.Windows.Forms.DialogResult class [System.Windows.Forms]System.Windows.Forms.MessageBox::Show(class [System.Windows.Forms]System.Windows.Forms.IWin32Window, string, string, valuetype [System.Windows.Forms]System.Windows.Forms.MessageBoxButtons, valuetype [System.Windows.Forms]System.Windows.Forms.MessageBoxIcon)
	IL_002d:  pop 
	IL_002e:  ldarg.0 
	IL_002f:  ldfld class JJSetup.Form1 JJSetup.Form1/'<>c__DisplayClassc'::'<>4__this'
	IL_0034:  call instance void class [System.Windows.Forms]System.Windows.Forms.Form::Close()
	IL_0039:  ret 
    } // end of method <>c__DisplayClassc::<DoInstall>b__9

  } // end of class <>c__DisplayClassc

  .class nested private auto ansi abstract sealed beforefieldinit '<MakeShortcut>o__SiteContainere'
  	extends [mscorlib]System.Object
  {
    .custom instance void class [mscorlib]System.Runtime.CompilerServices.CompilerGeneratedAttribute::'.ctor'() =  (01 00 00 00 ) // ....

    .field  public static  class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> '<>p__Sitef'
    .field  public static  class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> '<>p__Site10'
    .field  public static  class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> '<>p__Site11'
    .field  public static  class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> '<>p__Site12'
    .field  public static  class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Func`4<class [System.Core]System.Runtime.CompilerServices.CallSite,object,string,object>> '<>p__Site13'
    .field  public static  class [System.Core]System.Runtime.CompilerServices.CallSite`1<class [mscorlib]System.Action`2<class [System.Core]System.Runtime.CompilerServices.CallSite,object>> '<>p__Site14'

  } // end of class <MakeShortcut>o__SiteContainere

  } // end of class JJSetup.Form1
}

.namespace JJSetup
{
  .class private auto ansi abstract sealed beforefieldinit Program
  	extends [mscorlib]System.Object
  {

    // method line 25
    .method private static hidebysig 
           default void Main (string[] args)  cil managed 
    {
        .custom instance void class [mscorlib]System.STAThreadAttribute::'.ctor'() =  (01 00 00 00 ) // ....

        // Method begins at RVA 0x2cf0
	.entrypoint
	// Code size 119 (0x77)
	.maxstack 2
	.locals init (
		string	V_0,
		bool	V_1,
		class JJSetup.Form1	V_2)
	IL_0000:  ldc.i4.0 
	IL_0001:  stloc.1 
	IL_0002:  ldarg.0 
	IL_0003:  ldlen 
	IL_0004:  conv.i4 
	IL_0005:  ldc.i4.0 
	IL_0006:  ble.s IL_000e

	IL_0008:  ldarg.0 
	IL_0009:  ldc.i4.0 
	IL_000a:  ldelem.ref 
	IL_000b:  stloc.0 
	IL_000c:  br.s IL_0020

	IL_000e:  ldc.i4.s 0x1c
	IL_0010:  call string class [mscorlib]System.Environment::GetFolderPath(valuetype [mscorlib]System.Environment/SpecialFolder)
	IL_0015:  ldstr bytearray (
	50 00 72 00 6f 00 67 00 72 00 61 00 6d 00 73 00  // P.r.o.g.r.a.m.s.
	5c 00 ac 4e ac 4e a9 52 4b 62 01 )               // \..N.N.RKb.
	
	IL_001a:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	IL_001f:  stloc.0 
	IL_0020:  ldarg.0 
	IL_0021:  ldlen 
	IL_0022:  conv.i4 
	IL_0023:  ldc.i4.1 
	IL_0024:  ble.s IL_003c

	IL_0026:  ldarg.0 
	IL_0027:  ldc.i4.1 
	IL_0028:  ldelem.ref 
	IL_0029:  callvirt instance string string::ToLower()
	IL_002e:  ldstr "/test"
	IL_0033:  call bool string::op_Equality(string, string)
	IL_0038:  brfalse.s IL_003c

	IL_003a:  ldc.i4.1 
	IL_003b:  stloc.1 
	IL_003c:  call void class [System.Windows.Forms]System.Windows.Forms.Application::EnableVisualStyles()
	IL_0041:  ldc.i4.0 
	IL_0042:  call void class [System.Windows.Forms]System.Windows.Forms.Application::SetCompatibleTextRenderingDefault(bool)
	IL_0047:  ldloc.0 
	IL_0048:  ldloc.1 
	IL_0049:  newobj instance void class JJSetup.Form1::'.ctor'(string, bool)
	IL_004e:  stloc.2 
	IL_004f:  ldloc.2 
	IL_0050:  call void class [System.Windows.Forms]System.Windows.Forms.Application::Run(class [System.Windows.Forms]System.Windows.Forms.Form)
	IL_0055:  ldloc.2 
	IL_0056:  ldfld bool JJSetup.Form1::ok
	IL_005b:  brfalse.s IL_0076

	IL_005d:  ldloc.1 
	IL_005e:  brtrue.s IL_0076

	.try { // 0
	  IL_0060:  ldloc.0 
	  IL_0061:  ldstr bytearray (
	2f 54 a8 52 ac 4e ac 4e a9 52 4b 62 2e 00 76 00  // /T.R.N.N.RKb..v.
	62 00 73 00 01 )                                 // b.s..
	
	  IL_0066:  call string class [mscorlib]System.IO.Path::Combine(string, string)
	  IL_006b:  call class [System]System.Diagnostics.Process class [System]System.Diagnostics.Process::Start(string)
	  IL_0070:  pop 
	  IL_0071:  leave.s IL_0076

	} // end .try 0
	catch class [mscorlib]System.Object { // 0
	  IL_0073:  pop 
	  IL_0074:  leave.s IL_0076

	} // end handler 0
	IL_0076:  ret 
    } // end of method Program::Main

  } // end of class JJSetup.Program
}

