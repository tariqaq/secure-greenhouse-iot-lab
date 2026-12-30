# When the VM hangs or is slow

Found on `iot_ubuntu_server` (23 and 24 December 2026) and on a second test VM (30 December 2026). VirtualBox runs on Hyper-V on this laptop, and the VM can then lose clock ticks. The commands use Git Bash on the laptop. `VM=iot_ubuntu_server`, `VB="/c/Program Files/Oracle/VirtualBox/VBoxManage.exe"`.

## Which fault is it?

| What you see | Fault | Go to |
| --- | --- | --- |
| Screen stops at `Begin: Loading essential drivers` | RAID speed test waits for a lost clock tick | 1 |
| `watchdog: BUG: soft lockup - CPU#2 stuck` on the screen, SSH says `timed out during banner exchange` | Processor threads starved or clock ticks lost | 2 |
| Everything works, but slowly, and there is no VM window | Windows put the VM on the efficiency cores | 3 |

Look at the screen without opening the window: `"$VB" controlvm $VM screenshotpng screen.png`

## 1. Hang at "Loading essential drivers"

The real VM has the permanent fix (`deploy/platform/grub-greenhouse.cfg`), and the launcher restarts a VM that hangs this early. If the fix is lost, for example after a new installation:

1. Restart the VM: `"$VB" controlvm $VM reset`
2. The GRUB menu appears after an unfinished boot. Press `e`.
3. Go to the line that starts with `linux`, press `End`, add: `modprobe.blacklist=raid456,raid6_pq,btrfs,dm_raid`
4. Press `Ctrl+X`. The VM boots.
5. Make it permanent: **Start** in the launcher copies the file. By hand: copy `deploy/platform/grub-greenhouse.cfg` to `/etc/default/grub.d/99-greenhouse.cfg` on the VM and run `sudo update-grub`.

## 2. Soft lockup

1. Try a clean stop first: launcher **Stop**, or `"$VB" controlvm $VM acpipowerbutton`. Wait 60 seconds.
2. Only if nothing happens: `"$VB" controlvm $VM poweroff`. This cuts the power. MySQL repairs itself at the next start, but the last seconds of data can be lost.
3. Check the clock settings with `"$VB" showvminfo $VM --machinereadable | grep -E "hpet|largepages|paravirtprovider|memory=|cpus="`. Right values: `hpet="on"`, `largepages="off"`, `paravirtprovider="default"`, `memory=2048`, `cpus=3`. To correct them (VM off): `"$VB" modifyvm $VM --hpet on --large-pages off --paravirt-provider default`
4. Start the VM with its window (section 3).
5. After an interrupted package update: `sudo dpkg --configure -a`, then `sudo apt-get -f install`.
6. Run **Check** in the launcher. If data is damaged, restore a backup: `deploy/monitoring/README.md`.

If the VM still freezes when it is idle and wakes up when you connect to it:

- Stopgap: keep a ping running on the laptop, `ping -t 192.168.56.10`. Network traffic wakes the VM. This kept the test VM usable.
- Do not expect a cure from the paravirtualization setting:

| Date, VM | Setting | Result |
| --- | --- | --- |
| 16 December, project VM | `hyperv` | Ended a freeze during the MySQL set-up |
| Since 23 December, project VM (EFI) | `default` | Stable. 30 December: no lockup in 2 h 43 min |
| 30 December, test VM (BIOS) | `default` | Installation finished, but freezes of up to 3 minutes when idle |
| 30 December, test VM (BIOS) | `hyperv` | Still a stall when idle, and the clock ran wrong: 18 minutes of uptime after 6 minutes |

So keep `default` for the project VM. The test VM differs from it by BIOS instead of EFI firmware. Whether that is the cause was not tested.

Check for freezes: `sudo dmesg -T | grep -iE "soft lockup|stall"`. No line is good.

## 3. Always start the VM with its window

Windows moves a VM without a window to the efficiency cores. It then runs slowly and can lock up. Use the launcher, or `"$VB" startvm $VM --type gui`, never `--type headless`. The window can be behind other windows. To open the window of a VM that runs without one: `"$VB" controlvm $VM savestate`, then start it with `--type gui`. If the VM is already locked up, this does not help; use section 2.

A heavy load on the laptop (tests on all cores, rendering) makes both faults more likely.
